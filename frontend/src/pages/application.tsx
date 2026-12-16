import { ArrowLeft, Copy, ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { useAction, useBackgroundTask, useGet } from '@/api/hooks';
import type { ApplicationDetails, Attempt, Question, Resume } from '@/api/types';
import { Confirm } from '@/components/confirm';
import { Field } from '@/components/field';
import { Note, Query } from '@/components/states';
import { StatusDialog } from '@/components/status-change';
import { Score, Strip } from '@/components/strip';
import { Badge, type Tone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Panel } from '@/components/ui/panel';
import { HOLDER, TONE } from '@/lib/status';
import { useBlobUrl } from '@/lib/use-blob-url';
import { formatDateTime, isWebUrl, sentence } from '@/lib/utils';

const BEFORE = ['SAVED', 'INTERESTED', 'PENDING_REVIEW', 'READY_TO_APPLY'];
const SOURCE: Record<Question['answerSource'], string> = { NONE: '', PROFILE: 'From your profile', SAVED_ANSWER: 'Your saved answer', AI: 'Drafted by AI', USER: 'Your answer' };
const ATTEMPT: Record<Attempt['status'], [string, Tone]> = {
  STARTED: ['Running', 'info'], FILLED: ['Running', 'info'], SUBMITTING: ['Sending', 'info'], VERIFIED: ['Sent and confirmed', 'good'], UNCERTAIN: ['Not certain', 'warn'], BLOCKED: ['Stopped', 'warn'], FAILED: ['Failed before sending', 'bad'], NOT_SUBMITTED: ['Not sent', 'neutral'],
};
const ORIGIN: Record<string, string> = { USER: 'by you', EMAIL: 'from an email', AUTOMATION: 'by automation', SYSTEM: 'by CareerPilot' };

export function ApplicationPage() {
  const { id = '' } = useParams();
  const query = useGet<ApplicationDetails>(`/applications/${id}`);
  return (
    <>
      <Link to="/applications" className="mb-3 inline-flex items-center gap-1 text-primary hover:underline"><ArrowLeft className="size-4" aria-hidden />Applications</Link>
      <Query query={query} rows={6}>{(a) => <View a={a} />}</Query>
    </>
  );
}

function View({ a }: { a: ApplicationDetails }) {
  const navigate = useNavigate();
  const remove = useAction(() => api.delete(`/applications/${a.id}`), { refresh: ['applications', 'jobs', 'dashboard'], success: 'Removed from the tracker', onDone: () => void navigate('/applications') });
  const uncertain = a.attempts.find((x) => x.status === 'UNCERTAIN');
  return (
    <div className="space-y-5">
      <Strip holder={HOLDER[a.status]} className="flex-wrap">
        <Score value={a.job.match?.score} />
        <div className="strip-field flex-1 basis-64"><h1 className="text-2xl">{a.job.title}</h1><p className="text-lg">{a.job.company}{a.job.location && <span className="text-muted-foreground">, {a.job.location}</span>}</p></div>
        <div className="strip-field flex flex-col justify-center gap-1"><span><Badge tone={TONE[a.status]}>{sentence(a.status)}</Badge></span>{a.appliedAt && <span className="figure text-sm text-muted-foreground">Applied {formatDateTime(a.appliedAt)}</span>}</div>
      </Strip>
      <div className="flex flex-wrap gap-2">
        <StatusDialog id={a.id} current={a.status} next={a.nextStatuses} />
        {isWebUrl(a.applicationUrl) && <Button asChild variant="outline"><a href={a.applicationUrl} target="_blank" rel="noopener noreferrer">Open application page<ExternalLink aria-hidden /></a></Button>}
        <Button asChild variant="ghost"><Link to={`/jobs?job=${a.job.id}`}>See the job</Link></Button>
        <Confirm title="Remove this application?" description="Its history, answers and evidence are deleted. The job stays in your list." action="Remove application" onConfirm={() => remove.mutate(undefined)} trigger={<Button variant="ghost">Remove</Button>} />
      </div>

      {uncertain && <Uncertain a={a} attempt={uncertain} />}
      {a.status === 'PENDING_REVIEW' && a.reviewReasons.length > 0 && !uncertain && <Note tone="warn" title="Your review is needed"><ul className="list-disc pl-5">{a.reviewReasons.map((r) => <li key={r}>{r}</li>)}</ul></Note>}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-5">
          {BEFORE.includes(a.status) && <Prepare a={a} />}
          {a.questions.length > 0 && <Questions key={a.preparedAt} a={a} />}
          <CoverLetter key={a.coverLetter} a={a} />
          {a.attempts.length > 0 && <Panel title="Attempts and evidence"><ul className="divide-y">{a.attempts.map((x) => <AttemptRow key={x.id} id={a.id} x={x} />)}</ul></Panel>}
        </div>
        <div className="space-y-5">
          <ResumeChoice a={a} />
          <Notes key={a.notes} a={a} />
          {a.followUpDraft && <Panel title="Follow-up draft" action={<Button variant="outline" size="sm" onClick={() => void navigator.clipboard.writeText(a.followUpDraft!).then(() => toast.success('Copied'))}><Copy />Copy</Button>}><p className="whitespace-pre-line">{a.followUpDraft}</p><p className="mt-2 text-sm text-muted-foreground">CareerPilot never sends email. Copy this into your own mail.</p></Panel>}
          {a.events.length > 0 && <Panel title="Dates"><ul className="space-y-1">{a.events.map((e) => <li key={e.id}><Link className="hover:underline" to={`/calendar?event=${e.id}`}><span className="figure font-semibold">{formatDateTime(e.startsAt)}</span> {sentence(e.type)}</Link></li>)}</ul></Panel>}
          {a.emails.length > 0 && <Panel title="Emails"><ul className="space-y-2">{a.emails.map((e) => <li key={e.id}><p>{e.subject}</p><p className="text-sm text-muted-foreground">{formatDateTime(e.receivedAt)}, {sentence(e.classification).toLowerCase()}</p></li>)}</ul></Panel>}
          <Panel title="History">
            <ol className="space-y-2">{a.history.map((h) => <li key={h.id} className="border-l-3 pl-3" style={{ borderColor: HOLDER[h.toStatus] }}><p className="font-medium">{sentence(h.toStatus)}</p>{h.note && <p className="text-sm">{h.note}</p>}<p className="text-sm text-muted-foreground">{formatDateTime(h.createdAt)} {ORIGIN[h.origin]}</p></li>)}</ol>
          </Panel>
        </div>
      </div>
    </div>
  );
}

function Prepare({ a }: { a: ApplicationDetails }) {
  const [agreed, setAgreed] = useState(false);
  const refresh = ['applications'];
  const prepare = useBackgroundTask(() => api.post<{ taskId: string }>(`/applications/${a.id}/prepare`), { refresh, done: (t) => (t.result?.status === 'READY_TO_APPLY' ? 'Ready to apply' : 'Prepared. Some points need your review.') });
  const run = useBackgroundTask((action: 'fill' | 'submit') => api.post<{ taskId: string }>(`/applications/${a.id}/run`, { action, confirmed: agreed }), {
    refresh, done: (t) => ({ VERIFIED: 'Sent, and the site confirmed it', UNCERTAIN: 'The site did not confirm it. Please check.', NOT_SUBMITTED: 'Nothing was sent', BLOCKED: 'Stopped before sending', FILLED_FOR_REVIEW: 'The form is filled. Look at the picture under Attempts.' })[String(t.result?.result)] ?? 'Finished',
  });
  const { fillBlockedBy, submitBlockedBy } = a.automation;
  return (
    <Panel title="Apply">
      <p className="mb-3 max-w-prose text-muted-foreground">Preparing picks a resume and writes a cover letter. On sites you allow, it also reads the form and drafts the answers. Nothing is sent.</p>
      <Button variant={a.preparedAt ? 'outline' : 'default'} busy={prepare.running} onClick={() => prepare.start()}>{a.preparedAt ? 'Prepare again' : 'Prepare application'}</Button>
      {a.preparedAt && (
        <div className="mt-5 border-t pt-4">
          {submitBlockedBy.length === 0 ? (
            <div className="space-y-3">
              <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 size-4 accent-primary" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />I checked the answers, resume and cover letter, and they are true.</label>
              <div className="flex flex-wrap gap-2"><Button disabled={!agreed} busy={run.running} onClick={() => run.start('submit')}>Send application</Button><Button variant="outline" busy={run.running} onClick={() => run.start('fill')}>Only fill the form</Button></div>
            </div>
          ) : (
            <div className="space-y-3">
              <h3>CareerPilot cannot send this one</h3>
              <ul className="list-disc pl-5">{submitBlockedBy.map((r) => <li key={r}>{r}</li>)}</ul>
              {fillBlockedBy.length === 0 && <Button variant="outline" busy={run.running} onClick={() => run.start('fill')}>Fill the form and take a picture</Button>}
              <p className="text-muted-foreground">You can apply on the site yourself with the resume and letter below. Then change the status to Applied.</p>
            </div>
          )}
        </div>
      )}
      {(prepare.retrying ?? run.retrying) && <p role="status" className="mt-3 text-sm text-muted-foreground">Trying again soon: {prepare.retrying ?? run.retrying}</p>}
    </Panel>
  );
}

function Questions({ a }: { a: ApplicationDetails }) {
  const fields = a.questions.filter((q) => q.fieldType !== 'file');
  const sent = !BEFORE.includes(a.status) && a.status !== 'ON_HOLD';
  const [draft, setDraft] = useState<Record<string, { answer: string; remember: boolean }>>({});
  const save = useAction(() => api.put(`/applications/${a.id}/answers`, { answers: Object.entries(draft).map(([id, d]) => ({ id, answer: d.answer || null, remember: d.remember })) }), { refresh: ['applications', 'preferences'], success: 'Answers saved', onDone: () => setDraft({}) });
  const value = (q: Question) => draft[q.id]?.answer ?? q.answer ?? '';
  const set = (q: Question, change: Partial<{ answer: string; remember: boolean }>) => setDraft((d) => ({ ...d, [q.id]: { answer: value(q), remember: d[q.id]?.remember ?? false, ...change } }));
  return (
    <Panel title="Form questions">
      <div className="space-y-5">
        {fields.map((q) => {
          const choice = ['select', 'radio'].includes(q.fieldType) && q.options.length > 0;
          const props = { disabled: sent, value: value(q), onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => set(q, { answer: e.target.value }) };
          return (
            <div key={q.id}>
              <Field label={q.label + (q.required ? ' (required)' : '')} error={draft[q.id] ? undefined : (q.issue ?? undefined)} hint={[SOURCE[q.answerSource], q.suggestion].filter(Boolean).join('. ') || undefined}>
                {choice || q.fieldType === 'checkbox' ? <Select {...props}><option value="">Choose</option>{(choice ? q.options : ['Yes', 'No']).map((o) => <option key={o}>{o}</option>)}</Select>
                  : ['textarea', 'checkboxes'].includes(q.fieldType) ? <Textarea {...props} /> : <Input {...props} />}
              </Field>
              {q.fieldType === 'checkboxes' && <p className="text-sm text-muted-foreground">One choice per line: {q.options.join(', ')}</p>}
              {draft[q.id] && <label className="mt-1 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-primary" checked={draft[q.id]!.remember} onChange={(e) => set(q, { remember: e.target.checked })} />Use this answer again for exactly this question</label>}
            </div>
          );
        })}
      </div>
      {sent ? <p className="mt-4 text-muted-foreground">These are the answers on record. They cannot change after sending.</p> : <Button className="mt-5" disabled={!Object.keys(draft).length} busy={save.isPending} onClick={() => save.mutate(undefined)}>Save answers</Button>}
    </Panel>
  );
}

function CoverLetter({ a }: { a: ApplicationDetails }) {
  const [text, setText] = useState(a.coverLetter ?? '');
  const save = useAction(() => api.patch(`/applications/${a.id}`, { coverLetter: text }), { refresh: ['applications'], success: 'Cover letter saved' });
  return (
    <Panel title="Cover letter" action={a.coverLetterBy !== 'NONE' && <Badge>{{ AI: 'Drafted by AI', PROFILE: 'Made from your profile', USER: 'Edited by you', SAVED_ANSWER: '', NONE: '' }[a.coverLetterBy]}</Badge>}>
      <Field label="Text"><Textarea rows={9} value={text} onChange={(e) => setText(e.target.value)} placeholder="Prepare the application to get a draft, or write your own." /></Field>
      <div className="mt-3 flex gap-2"><Button variant="outline" disabled={text === (a.coverLetter ?? '')} busy={save.isPending} onClick={() => save.mutate(undefined)}>Save letter</Button>{text && <Button variant="ghost" onClick={() => void navigator.clipboard.writeText(text).then(() => toast.success('Copied'))}><Copy />Copy</Button>}</div>
    </Panel>
  );
}

function ResumeChoice({ a }: { a: ApplicationDetails }) {
  const resumes = useGet<Resume[]>('/resumes');
  const choose = useAction((resumeVersionId: string | null) => api.patch(`/applications/${a.id}`, { resumeVersionId }), { refresh: ['applications'], success: 'Resume chosen' });
  return (
    <Panel title="Resume used">
      <Field label="Version" hint={a.resumeVersion ? undefined : 'Preparing picks one: a tailored resume if there is one, otherwise your default.'}>
        <Select value={a.resumeVersion?.id ?? ''} disabled={!BEFORE.includes(a.status) && Boolean(a.resumeVersion)} onChange={(e) => choose.mutate(e.target.value || null)}>
          <option value="">None chosen</option>{resumes.data?.map((r) => <optgroup key={r.id} label={r.name}>{r.versions.map((v) => <option key={v.id} value={v.id}>v{v.version}: {v.fileName}</option>)}</optgroup>)}
        </Select>
      </Field>
    </Panel>
  );
}

function Notes({ a }: { a: ApplicationDetails }) {
  const [text, setText] = useState(a.notes ?? '');
  const save = useAction(() => api.patch(`/applications/${a.id}`, { notes: text }), { refresh: ['applications'], success: 'Notes saved' });
  return <Panel title="Notes"><Field label="Only for you"><Textarea value={text} onChange={(e) => setText(e.target.value)} /></Field><Button className="mt-3" variant="outline" disabled={text === (a.notes ?? '')} busy={save.isPending} onClick={() => save.mutate(undefined)}>Save notes</Button></Panel>;
}

function Uncertain({ a, attempt }: { a: ApplicationDetails; attempt: Attempt }) {
  const [note, setNote] = useState('');
  const resolve = useAction((submitted: boolean) => api.post(`/applications/${a.id}/attempts/${attempt.id}/resolve`, { submitted, note: note || 'Checked by hand' }), { refresh: ['applications', 'dashboard'], success: 'Thank you. The record is updated.' });
  return (
    <div className="rounded-md bg-buff px-4 py-4 text-buff-foreground">
      <h2>Did {a.job.company} receive this application?</h2>
      <p className="max-w-prose">CareerPilot pressed the send button, but the site did not confirm it. It will not try again until you answer. Look for a confirmation email, or check the employer’s site.</p>
      <Field label="How do you know? (optional)" className="my-3 max-w-md"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <div className="flex flex-wrap gap-2"><Button busy={resolve.isPending} onClick={() => resolve.mutate(true)}>Yes, it was received</Button><Button variant="outline" className="text-foreground" busy={resolve.isPending} onClick={() => resolve.mutate(false)}>No, it was not</Button></div>
    </div>
  );
}

function AttemptRow({ id, x }: { id: string; x: Attempt }) {
  const [label, tone] = ATTEMPT[x.status];
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-3"><Badge tone={tone}>{label}</Badge><span className="figure text-muted-foreground">{formatDateTime(x.startedAt)}</span>
        {x.hasScreenshot && <Dialog><DialogTrigger asChild><Button variant="outline" size="sm">See picture</Button></DialogTrigger><DialogContent title="Picture of the form" wide><Screenshot path={`/applications/${id}/attempts/${x.id}/screenshot`} /></DialogContent></Dialog>}
      </div>
      {x.evidenceText && <blockquote className="mt-2 border-l-3 pl-3">{x.evidenceText}</blockquote>}
      {x.error && <p className="mt-1">{x.error}</p>}
    </li>
  );
}

function Screenshot({ path }: { path: string }) {
  const { url, isError } = useBlobUrl(path);
  if (isError) return <Note tone="bad">The picture could not be loaded.</Note>;
  return url ? <img src={url} alt="The application form as CareerPilot saw it" className="w-full border" /> : <p role="status">Loading</p>;
}
