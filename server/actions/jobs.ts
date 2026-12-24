'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { addJobFromText } from '@/server/services/jobs';
import { requireUser } from '@/server/session';

export type PasteJobState = { error?: string };

const optional = z.string().trim().max(200);
const pasted = z.object({
  text: z
    .string()
    .trim()
    .min(200, 'That description is too short. Paste the full job post.')
    .max(100_000, 'That text is too long. Paste just the job post.'),
  title: optional,
  company: optional,
});

/** Saves a pasted job post (private to this user) and opens its page, where tailoring starts. */
export async function pasteJobAction(_previous: PasteJobState, form: FormData): Promise<PasteJobState> {
  const user = await requireUser();
  const parsed = pasted.safeParse({
    text: form.get('text'),
    title: form.get('title') ?? '',
    company: form.get('company') ?? '',
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the form and try again.' };
  const result = await addJobFromText(user.id, parsed.data);
  if (result.status !== 'OK') return { error: result.reason };
  redirect(`/jobs/${result.job.id}?tailor=1`);
}
