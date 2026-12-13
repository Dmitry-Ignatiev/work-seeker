import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job, SourceAdapter } from '@/server/discovery/types';

// Company boards are fetched over the network: fake them.
const fetchBoard = vi.hoisted(() => vi.fn<(board: { slug: string; companyName: string }) => Promise<Job[]>>());
vi.mock('@/server/discovery/ats/boards', async importOriginal => ({
  ...(await importOriginal<typeof import('@/server/discovery/ats/boards')>()),
  fetchBoard,
}));

const { db } = await import('@/server/db');
const { NotFoundError } = await import('@/server/errors');
const jobs = await import('@/server/services/jobs');
const { createTestUser, resetDatabase } = await import('../support/db');

const job = (over: Partial<Job> & Pick<Job, 'id' | 'source'>): Job => ({
  title: 'Backend Engineer',
  company: 'Acme',
  location: 'Tel Aviv, Israel',
  remote: false,
  tags: [],
  url: `https://jobs.example.com/${over.id}`,
  description: 'We build backend services in Go and Node.js.',
  ...over,
});

const adapter = (label: string, search: SourceAdapter['search']): SourceAdapter => ({
  name: 'jsearch',
  label,
  enabled: () => true,
  search,
});

describe('jobs service', () => {
  beforeEach(async () => {
    await resetDatabase();
    fetchBoard.mockReset();
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  describe('searchJobs', () => {
    it('merges sources, keeps Israeli and remote roles, dedupes, and saves the results', async () => {
      const telAviv = job({ id: 'jsearch:1', source: 'jsearch', postedAt: '2026-11-05T00:00:00Z' });
      const london = job({ id: 'jsearch:2', source: 'jsearch', location: 'London' });
      const remote = job({ id: 'remoteok:3', source: 'remoteok', title: 'Backend Developer', location: 'Worldwide', remote: true });
      const sameRoleElsewhere = job({ id: 'arbeitnow:4', source: 'arbeitnow', title: 'Backend  engineer' });
      const sources = [
        adapter('Google for Jobs', async () => [telAviv, london]),
        adapter('Remote OK', async () => [remote]),
        adapter('Broken board', async () => {
          throw new Error('boom');
        }),
        adapter('Arbeitnow', async () => [sameRoleElsewhere]),
      ];

      const result = await jobs.searchJobs({ query: 'backend' }, { sources });

      expect(result.jobs.map(j => j.title).sort()).toEqual(['Backend Developer', 'Backend Engineer']);
      expect(result.jobs.find(j => j.title === 'Backend Developer')).toMatchObject({ remote: true, source: 'Remote OK' });
      expect(result.sources).toEqual([
        { source: 'Google for Jobs', ok: true, found: 1 },
        { source: 'Remote OK', ok: true, found: 1 },
        { source: 'Broken board', ok: false, found: 0, error: 'unavailable right now' },
        { source: 'Arbeitnow', ok: true, found: 0 },
      ]);

      // The same search again updates the saved rows instead of duplicating them.
      const again = await jobs.searchJobs({ query: 'backend' }, { sources });
      expect(again.jobs.map(j => j.id).sort()).toEqual(result.jobs.map(j => j.id).sort());
      expect(await db.job.count()).toBe(2);
    });

    it('honours remoteOnly', async () => {
      const sources = [
        adapter('A', async () => [
          job({ id: 'jsearch:1', source: 'jsearch' }),
          job({ id: 'jsearch:2', source: 'jsearch', title: 'Backend Engineer (Remote)', location: 'Remote', remote: true }),
        ]),
      ];
      const result = await jobs.searchJobs({ query: 'backend', remoteOnly: true }, { sources });
      expect(result.jobs.map(j => j.remote)).toEqual([true]);
    });

    it('abroad keeps only remote jobs open to Israel, even when a city abroad is asked for', async () => {
      const sources = [
        adapter('A', async () => [
          job({ id: 'jsearch:10', source: 'jsearch', title: 'Backend Engineer', location: 'Berlin, Germany' }),
          job({ id: 'jsearch:11', source: 'jsearch', title: 'Backend Engineer', location: 'Remote - USA', remote: true }),
          job({ id: 'jsearch:12', source: 'jsearch', title: 'Backend Engineer (US only)', location: 'Remote', remote: true }),
          job({ id: 'jsearch:13', source: 'jsearch', title: 'Backend Engineer', location: 'Remote - EMEA', remote: true }),
          job({ id: 'jsearch:14', source: 'jsearch', title: 'Backend Engineer', location: 'Haifa, Israel' }),
        ]),
      ];
      const result = await jobs.searchJobs({ query: 'backend', location: 'Berlin' }, { sources });
      expect(result.jobs.map(j => j.location).sort()).toEqual(['Haifa, Israel', 'Remote - EMEA']);
    });

    it('drops jobs older than the picked age, keeping undated ones', async () => {
      const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
      const sources = [
        adapter('A', async () => [
          job({ id: 'jsearch:20', source: 'jsearch', title: 'Backend Engineer, Payments', postedAt: daysAgo(3) }),
          job({ id: 'jsearch:21', source: 'jsearch', title: 'Backend Engineer, Search', postedAt: daysAgo(45) }),
          job({ id: 'jsearch:22', source: 'jsearch', title: 'Backend Engineer, Data' }),
        ]),
      ];
      const recent = await jobs.searchJobs({ query: 'backend', maxAgeDays: 30 }, { sources });
      expect(recent.jobs.map(j => j.title).sort()).toEqual(['Backend Engineer, Data', 'Backend Engineer, Payments']);
      const any = await jobs.searchJobs({ query: 'backend' }, { sources });
      expect(any.jobs).toHaveLength(3);
    });
  });

  describe('company boards', () => {
    async function seedBoard() {
      return db.careerSource.create({ data: { ats: 'GREENHOUSE', slug: 'acme', companyName: 'Acme' } });
    }

    it('stores Israeli and remote roles, then closes roles that leave the board', async () => {
      const source = await seedBoard();
      const il = job({ id: 'greenhouse:acme:1', source: 'greenhouse' });
      const remote = job({ id: 'greenhouse:acme:2', source: 'greenhouse', title: 'Backend Engineer, EMEA', location: 'Remote', remote: true });
      const nyc = job({ id: 'greenhouse:acme:3', source: 'greenhouse', location: 'New York' });
      fetchBoard.mockResolvedValueOnce([il, remote, nyc]);

      expect(await jobs.refreshBoard(source)).toBe(2);
      expect(await db.job.count({ where: { careerSourceId: source.id, closedAt: null } })).toBe(2);

      fetchBoard.mockResolvedValueOnce([il]);
      await jobs.refreshBoard(source);
      const closed = await db.job.findFirstOrThrow({ where: { sourceJobId: 'acme:2' } });
      expect(closed.closedAt).not.toBeNull();

      // Fresh boards are searched from the database, without fetching again.
      const found = await jobs.companyBoards.search({ query: 'backend' });
      expect(found.map(j => j.id)).toEqual(['greenhouse:acme:1']);
      expect(fetchBoard).toHaveBeenCalledTimes(2);
    });

    it('records a failing board instead of throwing from a search', async () => {
      await seedBoard();
      fetchBoard.mockRejectedValueOnce(new Error('boards-api.greenhouse.io responded 404'));
      await expect(jobs.companyBoards.search({ query: 'backend' })).resolves.toEqual([]);
      const source = await db.careerSource.findFirstOrThrow();
      expect(source.lastError).toContain('404');
    });

    it('follows a company from its careers link', async () => {
      const user = await createTestUser();
      fetchBoard.mockResolvedValue([job({ id: 'lever:newco:9', source: 'lever', title: 'QA Engineer' })]);

      const result = await jobs.followCompany(user.id, 'https://jobs.lever.co/newco', 'NewCo');
      expect(result).toEqual({ status: 'OK', companyName: 'NewCo', openRoles: 1, alreadyFollowed: false });
      expect(await db.careerSource.findFirstOrThrow()).toMatchObject({ ats: 'LEVER', slug: 'newco', addedByUserId: user.id });

      expect(await jobs.followCompany(user.id, 'https://example.com/careers')).toMatchObject({ status: 'UNSUPPORTED' });
    });
  });

  describe('adding a job by link or text', () => {
    const description = 'Senior Backend Engineer at Acme in Tel Aviv. '.repeat(10);

    it('keeps pasted jobs private to their owner', async () => {
      const alice = await createTestUser();
      const bob = await createTestUser();
      const added = await jobs.addJobFromText(alice.id, { text: description, title: 'Senior Backend Engineer', company: 'Acme' });
      if (added.status !== 'OK') throw new Error(added.status);

      expect(added.job).toMatchObject({ title: 'Senior Backend Engineer', company: 'Acme', source: 'Description you pasted' });
      await expect(jobs.getJobForUser(bob.id, added.job.id)).rejects.toThrow(NotFoundError);
      await expect(jobs.getJobForUser(alice.id, added.job.id)).resolves.toMatchObject({ ownerUserId: alice.id });

      const again = await jobs.addJobFromText(alice.id, { text: description });
      expect(again).toMatchObject({ status: 'OK', job: { id: added.job.id } });
    });

    it('rejects descriptions that are too short', async () => {
      const user = await createTestUser();
      expect(await jobs.addJobFromText(user.id, { text: 'Backend dev' })).toMatchObject({ status: 'INVALID' });
    });

    it('asks for a paste for LinkedIn links, without fetching them', async () => {
      const user = await createTestUser();
      expect(await jobs.addJobFromUrl(user.id, 'https://www.linkedin.com/jobs/view/123')).toMatchObject({ status: 'NEEDS_PASTE' });
      expect(await jobs.addJobFromUrl(user.id, 'not a link')).toMatchObject({ status: 'INVALID' });
    });
  });
});
