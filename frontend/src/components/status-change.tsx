import { useState } from 'react';
import { api } from '@/api/client';
import { useAction } from '@/api/hooks';
import { APPLICATION_STATUSES, type ApplicationStatus } from '@/api/types';
import { sentence } from '@/lib/utils';
import { Field } from './field';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogTrigger } from './ui/dialog';
import { Select, Textarea } from './ui/input';

interface Change { id: string; status: ApplicationStatus; note?: string; correction?: boolean }
export const useStatusChange = (onDone?: () => void) => useAction(
  ({ id, ...body }: Change) => api.post(`/applications/${id}/status`, body), { refresh: ['applications', 'jobs', 'dashboard'], success: (_, c) => `Moved to ${sentence(c.status).toLowerCase()}`, onDone },
);

/** Offers the usual next steps. Any other status is a correction, which asks for a reason. */
export function StatusDialog({ id, current, next }: { id: string; current: ApplicationStatus; next: ApplicationStatus[] }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<ApplicationStatus | ''>('');
  const [note, setNote] = useState('');
  const change = useStatusChange(() => { setOpen(false); setStatus(''); setNote(''); });
  const correction = status !== '' && !next.includes(status);
  const others = APPLICATION_STATUSES.filter((s) => s !== current && !next.includes(s));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline">Change status</Button></DialogTrigger>
      <DialogContent title="Change status" description={`Now: ${sentence(current)}`}>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (status) change.mutate({ id, status, note: note || undefined, correction }); }}>
          <Field label="New status">
            <Select required value={status} onChange={(e) => setStatus(e.target.value as ApplicationStatus)}>
              <option value="">Choose</option>
              {next.length > 0 && <optgroup label="Next steps">{next.map((s) => <option key={s} value={s}>{sentence(s)}</option>)}</optgroup>}
              <optgroup label="Correct a mistake">{others.map((s) => <option key={s} value={s}>{sentence(s)}</option>)}</optgroup>
            </Select>
          </Field>
          <Field label={correction ? 'Why is the current status wrong?' : 'Note (optional)'}><Textarea required={correction} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <div className="flex justify-end"><Button type="submit" busy={change.isPending}>Change status</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
