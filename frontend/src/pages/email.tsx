import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, refreshSession } from '@/api/client';
import { useAction, useBackgroundTask, useGet } from '@/api/hooks';
import { type ApplicationSummary, EMAIL_CLASSES, type EmailClass, type EmailEvent, type EmailStatus, type Page } from '@/api/types';
import { Confirm } from '@/components/confirm';
import { Field } from '@/components/field';
import { PageHeader } from '@/components/layout';
import { Pager } from '@/components/pager';
import { Empty, Note, Query } from '@/components/states';
import { Badge, type Tone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Select } from '@/components/ui/input';
import { Panel } from '@/components/ui/panel';
import { formatDateTime, sentence, timeAgo } from '@/lib/utils';

const CLASS_TONE: Record<EmailClass, Tone> = { APPLICATION_CONFIRMATION: 'info', REJECTION: 'bad', ASSESSMENT: 'info', INTERVIEW: 'info', OFFER: 'good', RECRUITER_RESPONSE: 'neutral', OTHER: 'neutral' };
const STATE: Record<EmailEvent['reviewState'], string> = { APPLIED: 'Status updated', NEEDS_REVIEW: 'Needs your decision', INFORMATIONAL: 'No change needed', CORRECTED: 'Decided by you', IGNORED: 'Ignored' };
const FAILED: Record<string, string> = {
  SCOPE_MISSING: 'You did not give permission to read Gmail. Connect again and tick the Gmail box.', NO_REFRESH_TOKEN: 'Google did not give lasting access. Remove CareerPilot at myaccount.google.com/permissions, then connect again.', OAUTH_REJECTED: 'The sign-in could not be verified. Start again from this page.',
};

export function EmailPage() {
  const [params, setParams] = useSearchParams();
  const review = params.get('review') === '1';
  const page = Number(params.get('page') ?? 1);
  const status = useGet<EmailStatus>('/email/accounts');
  const events = useGet<Page<EmailEvent> & { needsReview: number }>(`/email/events?page=${page}${review ? '&reviewState=NEEDS_REVIEW' : ''}`, { keep: true });
  const result = params.get('gmail');
  return (
    <>
      <PageHeader title="Email" intro="CareerPilot reads new messages about your applications. It cannot send, change or delete email." />
      <div className="space-y-5">
        {result === 'connected' && <Note tone="good" title="Gmail is connected">The first sync looks at the last 30 days.</Note>}
        {result === 'cancelled' && <Note>Gmail was not connected.</Note>}
        {result === 'failed' && <Note tone="bad" title="Gmail could not be connected">{FAILED[params.get('reason') ?? ''] ?? 'Google refused the request. Check the OAuth settings on the server.'}</Note>}
        <Query query={status} rows={1}>{(s) => <Connection s={s} />}</Query>
        <section>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2>Messages about applications</h2>
            <div role="group" aria-label="Filter" className="flex"><Button size="sm" variant={review ? 'outline' : 'default'} className="rounded-r-none" aria-pressed={!review} onClick={() => setParams({})}>All</Button><Button size="sm" variant={review ? 'default' : 'outline'} className="rounded-l-none" aria-pressed={review} onClick={() => setParams({ review: '1' })}>Needs a decision{events.data?.needsReview ? ` (${events.data.needsReview})` : ''}</Button></div>
          </div>
          <Query query={events}>
            {(d) => d.items.length ? <><ul className="divide-y rounded-lg bg-surface">{d.items.map((e) => <EmailRow key={e.id} e={e} />)}</ul><Pager {...d} onPage={(p) => setParams({ ...(review ? { review: '1' } : {}), page: String(p) })} /></>
              : review ? <Empty title="Nothing needs a decision" /> : <Empty title="No messages yet">Confirmations, interviews, offers and rejections appear here after Gmail is connected.</Empty>}
          </Query>
        </section>
      </div>
    </>
  );
}

function Connection({ s }: { s: EmailStatus }) {
  const connect = useAction(async () => {
    // A fresh session lasts through the visit to Google.
    await refreshSession();
    return api.post<{ url: string }>('/email/gmail/connect');
  }, { onDone: (r) => window.location.assign(r.url) });
  const sync = useBackgroundTask((id: string) => api.post<{ taskId: string }>(`/email/accounts/${id}/sync`), { refresh: ['email', 'applications', 'calendar'], done: (t) => { const r = t.result as { checked: number; relevant: number }; return `Checked ${r.checked} messages, ${r.relevant} about applications`; } });
  const disconnect = useAction((id: string) => api.post(`/email/accounts/${id}/disconnect`), { refresh: ['email', 'dashboard'], success: 'Gmail disconnected, and its access deleted' });
  if (!s.configured) return <Note tone="warn" title="Gmail is waiting for setup on the server">Create a Google OAuth client and set the three GOOGLE_ variables on the backend. Part H of SETUP_GUIDE.md shows each step.</Note>;
  if (!s.accounts.length) return <Panel title="Connect Gmail"><p className="mb-3 max-w-prose">Google asks for permission to read your mail. Only messages about applications are opened, and only the subject, sender and a short extract are stored.</p><Button busy={connect.isPending} onClick={() => connect.mutate(undefined)}>Connect Gmail</Button></Panel>;
  return (
    <Panel title="Gmail">
      {s.accounts.map((a) => (
        <div key={a.id} className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1 basis-60"><p className="font-semibold">{a.emailAddress} <Badge tone={a.status === 'CONNECTED' ? 'good' : 'bad'}>{a.status === 'CONNECTED' ? 'Connected' : 'Connect again'}</Badge></p><p className="text-sm text-muted-foreground">{a.lastSyncedAt ? `Last checked ${timeAgo(a.lastSyncedAt)}` : 'Not checked yet'}</p>{a.lastError && <p className="text-sm text-destructive">{a.lastError}</p>}</div>
          {a.status === 'CONNECTED' ? <Button variant="outline" busy={sync.running} onClick={() => sync.start(a.id)}>Check now</Button> : <Button busy={connect.isPending} onClick={() => connect.mutate(undefined)}>Connect again</Button>}
          <Confirm title="Disconnect Gmail?" description="CareerPilot deletes its access. Messages it already recorded stay." action="Disconnect" onConfirm={() => disconnect.mutate(a.id)} trigger={<Button variant="ghost">Disconnect</Button>} />
        </div>
      ))}
    </Panel>
  );
}

function EmailRow({ e }: { e: EmailEvent }) {
  return (
    <li className={`flex flex-wrap items-start gap-3 px-4 py-3 ${e.reviewState === 'NEEDS_REVIEW' ? 'bg-buff/50' : ''}`}>
      <div className="min-w-0 flex-1 basis-72">
        <p className="font-semibold">{e.subject || 'No subject'}</p>
        <p className="text-sm text-muted-foreground">{e.fromName ?? e.fromAddress}, {formatDateTime(e.receivedAt)}</p>
        {e.evidence[0] && <p className="mt-1 text-sm">“{e.evidence[0]}”</p>}
        {e.application && <Link className="text-primary underline underline-offset-3" to={`/applications/${e.application.id}`}>{e.application.job.title}, {e.application.job.company}</Link>}
      </div>
      <div className="flex flex-col items-start gap-1 sm:items-end"><Badge tone={CLASS_TONE[e.classification]}>{sentence(e.classification)}</Badge><span className="text-sm text-muted-foreground">{STATE[e.reviewState]}</span></div>
      <Decide e={e} />
    </li>
  );
}

function Decide({ e }: { e: EmailEvent }) {
  const [open, setOpen] = useState(false);
  const refresh = ['email', 'applications', 'dashboard', 'calendar'];
  const applications = useGet<Page<ApplicationSummary>>(open ? '/applications?pageSize=500' : null);
  const [f, setF] = useState({ classification: e.classification, applicationId: e.applicationId ?? '', updateStatus: true });
  const save = useAction(() => api.post(`/email/events/${e.id}/correct`, { ...f, applicationId: f.applicationId || null }), { refresh, success: 'Saved', onDone: () => setOpen(false) });
  const ignore = useAction(() => api.post(`/email/events/${e.id}/ignore`), { refresh, success: 'Ignored', onDone: () => setOpen(false) });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm" variant={e.reviewState === 'NEEDS_REVIEW' ? 'default' : 'outline'}>{e.reviewState === 'NEEDS_REVIEW' ? 'Decide' : 'Correct'}</Button></DialogTrigger>
      <DialogContent title="What is this message?" description={e.subject}>
        <form className="space-y-4" onSubmit={(ev) => { ev.preventDefault(); save.mutate(undefined); }}>
          <Field label="It is"><Select value={f.classification} onChange={(ev) => setF({ ...f, classification: ev.target.value as EmailClass })}>{EMAIL_CLASSES.map((c) => <option key={c} value={c}>{sentence(c)}</option>)}</Select></Field>
          <Field label="It is about"><Select value={f.applicationId} onChange={(ev) => setF({ ...f, applicationId: ev.target.value })}><option value="">No application</option>{applications.data?.items.map((a) => <option key={a.id} value={a.id}>{a.job.title}, {a.job.company} ({sentence(a.status).toLowerCase()})</option>)}</Select></Field>
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-primary" checked={f.updateStatus} onChange={(ev) => setF({ ...f, updateStatus: ev.target.checked })} />Also update the status of the application</label>
          <div className="flex justify-end gap-2"><Button variant="ghost" busy={ignore.isPending} onClick={() => ignore.mutate(undefined)}>Ignore message</Button><Button type="submit" busy={save.isPending}>Save decision</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
