import { PasteJobForm } from '@/components/jobs/paste-job-form';

export const metadata = { title: 'Paste a job' };

/** Static shell; the form's Server Action checks the session. */
export default function PasteJobPage() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold">Paste a job</h1>
        <p className="text-sm text-muted-foreground">
          Found a job on LinkedIn or anywhere else? Paste its description and tailor your CV to it. Only you can see
          what you paste.
        </p>
      </div>
      <PasteJobForm />
    </div>
  );
}
