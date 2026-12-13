import { cached, getJson } from '../http';
import { isIsraelLocation } from '../location';
import { formatSalary } from '../text';
import type { Job, SourceAdapter } from '../types';

interface JSearchJob {
  job_id: string;
  job_title: string;
  employer_name: string;
  job_publisher?: string;
  job_employment_type?: string;
  job_apply_link: string;
  job_description: string;
  job_is_remote?: boolean;
  job_location?: string;
  job_city?: string;
  job_state?: string;
  job_country?: string;
  job_posted_at_datetime_utc?: string;
  job_min_salary?: number | null;
  job_max_salary?: number | null;
  job_salary_currency?: string | null;
}

const TTL = 30 * 60 * 1000;

/**
 * Where the job is, as text the location filter understands. Google writes many Israeli places in Hebrew, some
 * not on our list ("ראשון לציון"), so an Israeli country code is spelled out rather than left to the city name.
 */
export function jsearchLocation(j: Pick<JSearchJob, 'job_location' | 'job_city' | 'job_state' | 'job_country' | 'job_is_remote'>): string {
  const text = j.job_location || [j.job_city, j.job_state, j.job_country].filter(Boolean).join(', ');
  if (j.job_country === 'IL' && !isIsraelLocation(text)) return text ? `${text}, Israel` : 'Israel';
  return text || (j.job_is_remote ? 'Remote' : 'Unknown');
}

/** JSearch (RapidAPI): aggregates Google for Jobs (LinkedIn, Indeed, Glassdoor…). Needs JSEARCH_API_KEY. */
export const jsearch: SourceAdapter = {
  name: 'jsearch',
  label: 'JSearch',
  enabled: () => Boolean(process.env.JSEARCH_API_KEY),
  // Often slower than the 8 s default (12 s measured). getJson gives up at 15 s.
  timeoutMs: 15_000,
  async search({ query, location, remoteOnly }) {
    // Without `country`, JSearch searches the US. Places abroad are dropped later (only remote jobs count there).
    const place = location && isIsraelLocation(location) ? location : 'Israel';
    const params = new URLSearchParams({ query: `${query} in ${place}`, country: 'il', num_pages: '1' });
    if (remoteOnly) params.set('work_from_home', 'true');
    const data = await cached(`jsearch:${params}`, TTL, () =>
      getJson<{ data?: { jobs?: JSearchJob[] } }>(`https://jsearch.p.rapidapi.com/search-v2?${params}`, {
        headers: {
          'X-RapidAPI-Key': process.env.JSEARCH_API_KEY!,
          'X-RapidAPI-Host': 'jsearch.p.rapidapi.com',
        },
      }),
    );
    return (data.data?.jobs ?? []).map(
      (j): Job => {
        const cur = j.job_salary_currency;
        const symbol = !cur || cur === 'USD' ? '$' : `${cur} `;
        return {
          id: `jsearch:${j.job_id}`,
          source: 'jsearch',
          title: j.job_title,
          company: j.employer_name,
          location: jsearchLocation(j),
          remote: Boolean(j.job_is_remote),
          salary: formatSalary(j.job_min_salary, j.job_max_salary, symbol),
          tags: [j.job_employment_type, j.job_publisher].filter(Boolean) as string[],
          url: j.job_apply_link,
          postedAt: j.job_posted_at_datetime_utc,
          description: j.job_description,
        };
      },
    );
  },
};
