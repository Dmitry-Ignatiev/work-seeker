'use client';

import { WandSparklesIcon } from 'lucide-react';
import { useActionState, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { pasteJobAction, type PasteJobState } from '@/server/actions/jobs';

const initial: PasteJobState = {};

export function PasteJobForm() {
  const [state, action, pending] = useActionState(pasteJobAction, initial);
  // Controlled, so a rejected post stays in the boxes (React clears uncontrolled forms after an action).
  const [fields, setFields] = useState({ text: '', title: '', company: '' });
  const bind = (name: keyof typeof fields) => ({
    id: `paste-${name}`,
    name,
    value: fields[name],
    onChange: (event: { target: { value: string } }) => setFields(current => ({ ...current, [name]: event.target.value })),
  });

  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="paste-text">Job description</Label>
        <Textarea
          {...bind('text')}
          dir="auto"
          required
          rows={12}
          placeholder="Paste the whole job post: the role, what they ask for, the requirements."
          className="max-h-[28rem] min-h-60"
          aria-describedby={state.error ? 'paste-error' : undefined}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="paste-title">Job title (optional)</Label>
          <Input {...bind('title')} dir="auto" maxLength={200} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="paste-company">Company (optional)</Label>
          <Input {...bind('company')} dir="auto" maxLength={200} />
        </div>
      </div>
      {state.error && (
        <p id="paste-error" role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      <Button type="submit" size="lg" className="self-start" disabled={pending || !fields.text.trim()}>
        <WandSparklesIcon aria-hidden /> {pending ? 'Saving…' : 'Tailor my CV'}
      </Button>
    </form>
  );
}
