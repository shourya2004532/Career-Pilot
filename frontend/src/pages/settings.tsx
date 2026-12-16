import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { z } from 'zod';
import { api } from '@/api/client';
import { useAction, useGet } from '@/api/hooks';
import { type AiStatus, type DataExport, type EmailStatus, type Health, NOTIFICATION_TYPES, type NotificationType, type Preferences, type TaskRow, type User } from '@/api/types';
import { Field } from '@/components/field';
import { PageHeader } from '@/components/layout';
import { Note, Query } from '@/components/states';
import { Badge, type Tone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Panel } from '@/components/ui/panel';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { download } from '@/lib/use-blob-url';
import { formatDateTime, sentence, timeAgo } from '@/lib/utils';
import { BudgetForm } from './ai';

export function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <Tabs defaultValue="account">
        <TabsList aria-label="Settings sections">{['Account', 'Integrations', 'Notifications', 'Budget', 'Background work', 'Data'].map((t) => <TabsTrigger key={t} value={t.toLowerCase().split(' ')[0]!}>{t}</TabsTrigger>)}</TabsList>
        <TabsContent value="account"><Account /></TabsContent><TabsContent value="integrations"><Integrations /></TabsContent><TabsContent value="notifications"><NotificationSettings /></TabsContent>
        <TabsContent value="budget"><AiBudget /></TabsContent><TabsContent value="background"><Tasks /></TabsContent><TabsContent value="data"><Data /></TabsContent>
      </Tabs>
    </>
  );
}

const passwords = z.object({ currentPassword: z.string().min(1, 'Enter your current password'), newPassword: z.string().min(12, 'Use at least 12 characters'), repeat: z.string() }).refine((v) => v.newPassword === v.repeat, { path: ['repeat'], message: 'The passwords are not the same' });

function Account() {
  const me = useGet<User>('/auth/me');
  const zone = useAction((timezone: string) => api.patch('/auth/me', { timezone }), { refresh: ['auth'], success: 'Time zone saved' });
  const { register, handleSubmit, reset, formState: { errors } } = useForm({ resolver: zodResolver(passwords), defaultValues: { currentPassword: '', newPassword: '', repeat: '' } });
  const change = useAction(({ currentPassword, newPassword }: z.infer<typeof passwords>) => api.post('/auth/password', { currentPassword, newPassword }), { success: 'Password changed. Other devices were logged out.', onDone: () => reset() });
  return (
    <Query query={me}>
      {(u) => (
        <div className="grid items-start gap-5 lg:grid-cols-2">
          <Panel title="Account"><p>{u.email}</p><p className="mb-4 text-muted-foreground">This is the only account. Nobody else can create one.</p>
            <Field label="Time zone" hint="Used for budgets, limits and times in emails."><Select value={u.timezone} onChange={(e) => zone.mutate(e.target.value)}>{[...new Set([u.timezone, ...Intl.supportedValuesOf('timeZone')])].map((z) => <option key={z}>{z}</option>)}</Select></Field>
          </Panel>
          <Panel title="Change password">
            <form className="space-y-4" onSubmit={(e) => void handleSubmit((v) => change.mutate(v))(e)} noValidate>
              <Field label="Current password" error={errors.currentPassword?.message}><Input type="password" autoComplete="current-password" {...register('currentPassword')} /></Field>
              <Field label="New password" error={errors.newPassword?.message}><Input type="password" autoComplete="new-password" {...register('newPassword')} /></Field>
              <Field label="Repeat new password" error={errors.repeat?.message}><Input type="password" autoComplete="new-password" {...register('repeat')} /></Field>
              <Button type="submit" busy={change.isPending}>Change password</Button>
            </form>
          </Panel>
        </div>
      )}
    </Query>
  );
}

function Integrations() {
  const health = useGet<Health>('/health/details');
  const email = useGet<EmailStatus>('/email/accounts');
  const ai = useGet<AiStatus>('/ai/status');
  const tested = ai.data?.prices.find((p) => p.model === ai.data?.model)?.lastTestOk;
  const row = (name: string, state: [string, Tone], text: string, to?: string) => <li className="flex flex-wrap items-center gap-3 py-3"><div className="min-w-0 flex-1 basis-60"><p className="font-semibold">{to ? <Link className="hover:underline" to={to}>{name}</Link> : name}</p><p className="text-muted-foreground">{text}</p></div><Badge tone={state[1]}>{state[0]}</Badge></li>;
  return (
    <Query query={health}>
      {(h) => (
        <Panel title="Integrations">
          {h.bootstrapSecretSet && <div className="mb-3"><Note tone="warn" title="Remove the bootstrap secret">The account exists, so BOOTSTRAP_SECRET is no longer needed. Delete it from the backend’s environment.</Note></div>}
          <ul className="divide-y">
            {row('AICredits', !h.integrations.ai ? ['Needs setup', 'warn'] : tested ? ['Working', 'good'] : tested === false ? ['Last test failed', 'bad'] : ['Set up, not tested', 'info'], h.integrations.ai ? 'Test it on the AI activity page.' : 'Set AICREDITS_API_KEY and AICREDITS_MODEL on the backend.', '/ai')}
            {row('Gmail', !h.integrations.gmail ? ['Needs setup', 'warn'] : email.data?.accounts.some((a) => a.status === 'CONNECTED') ? ['Connected', 'good'] : ['Not connected', 'info'], h.integrations.gmail ? 'Connect it on the Email page.' : 'Set the three GOOGLE_ variables on the backend.', '/email')}
            {row('Adzuna job search', h.integrations.adzuna ? ['Set up', 'good'] : ['Optional', 'neutral'], h.integrations.adzuna ? 'Add it as a job source to use it.' : 'Set ADZUNA_APP_ID and ADZUNA_APP_KEY to search many job boards at once.', '/preferences?tab=sources')}
            {row('Form automation', h.automationEnabled ? ['On', 'good'] : ['Off', 'neutral'], h.automationEnabled ? 'Works on the sites you allow in Preferences.' : 'Set AUTOMATION_ENABLED to true on the backend to allow it.', '/preferences?tab=automation')}
            {row('Background worker', h.worker.enabled ? ['Running', 'good'] : ['Off', 'bad'], h.worker.lastPollAt ? `Last looked for work ${timeAgo(h.worker.lastPollAt)}. ${h.worker.running} running.` : 'Searches, scores and syncs do not run in this process.')}
          </ul>
        </Panel>
      )}
    </Query>
  );
}

const LABELS: Record<NotificationType, string> = {
  JOB_MATCH: 'Strong job matches', APPLICATION: 'Applications that are ready or sent', REVIEW_NEEDED: 'Something needs your review', EMAIL_UPDATE: 'Status changes from email', INTERVIEW: 'Interviews found in email', REMINDER: 'Reminders and follow-ups', AI_BUDGET: 'AI budget', SYSTEM: 'Connection problems',
};
function NotificationSettings() {
  const query = useGet<Preferences>('/preferences');
  const save = useAction((notificationSettings: Preferences['notificationSettings']) => api.patch('/preferences', { notificationSettings }), { refresh: ['preferences'] });
  const interval = useAction((emailSyncIntervalMinutes: number) => api.patch('/preferences', { emailSyncIntervalMinutes }), { refresh: ['preferences'], success: 'Saved' });
  return (
    <Query query={query}>
      {(p) => (
        <Panel title="Notifications"><p className="mb-2 text-muted-foreground">They appear under the bell. CareerPilot does not send email.</p>
          <ul className="max-w-xl divide-y">{NOTIFICATION_TYPES.map((t) => <li key={t}><label className="flex min-h-11 items-center justify-between gap-4">{LABELS[t]}<Switch checked={p.notificationSettings[t] !== false} onCheckedChange={(on) => save.mutate({ ...p.notificationSettings, [t]: on })} /></label></li>)}</ul>
          <Field label="Check Gmail every" className="mt-4 max-w-xs"><Select value={p.emailSyncIntervalMinutes} onChange={(e) => interval.mutate(Number(e.target.value))}>{[...new Set([10, 15, 30, 60, 180, 720, 1440, p.emailSyncIntervalMinutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m < 60 ? `${m} minutes` : m === 60 ? 'hour' : `${m / 60} hours`}</option>)}</Select></Field>
        </Panel>
      )}
    </Query>
  );
}

function AiBudget() {
  const query = useGet<AiStatus>('/ai/status');
  return <Query query={query}>{(s) => <Panel title="AI budget" action={<Link className="text-primary underline underline-offset-3" to="/ai">See AI activity</Link>}><BudgetForm key={s.budget.limit} limit={s.budget.limit} warnAt={s.budget.warnAtPercent} /></Panel>}</Query>;
}

const TASK: Record<TaskRow['status'], [string, Tone]> = { PENDING: ['Waiting', 'neutral'], PROCESSING: ['Running', 'info'], COMPLETED: ['Done', 'good'], FAILED: ['Failed', 'bad'], CANCELLED: ['Cancelled', 'neutral'], RETRY_SCHEDULED: ['Will try again', 'warn'] };
function Tasks() {
  const query = useGet<TaskRow[]>('/tasks', { refetchInterval: 5000 });
  const cancel = useAction((id: string) => api.post(`/tasks/${id}/cancel`), { refresh: ['tasks'], success: 'Cancelled' });
  const retry = useAction((id: string) => api.post(`/tasks/${id}/retry`), { refresh: ['tasks'], success: 'Queued again' });
  return (
    <Panel title="Background work"><p className="mb-2 text-muted-foreground">The last 100 tasks. They are kept in the database, so a restart does not lose them.</p>
      <Query query={query}>
        {(list) => list.length ? <ul className="divide-y">{list.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2"><span className="w-56 font-medium">{sentence(t.type)}</span><Badge tone={TASK[t.status][1]}>{t.waitingFor === 'AI_BUDGET' ? 'Waits for AI budget' : TASK[t.status][0]}</Badge><span className="figure text-sm text-muted-foreground">{formatDateTime(t.createdAt)}</span>
            <span className="min-w-0 flex-1 basis-48 truncate text-sm" title={t.lastError ?? undefined}>{t.lastError}</span>
            {['PENDING', 'RETRY_SCHEDULED', 'PROCESSING'].includes(t.status) && <Button variant="ghost" size="sm" disabled={t.cancelRequested} onClick={() => cancel.mutate(t.id)}>{t.cancelRequested ? 'Stopping' : 'Cancel'}</Button>}
            {['FAILED', 'CANCELLED'].includes(t.status) && t.type !== 'APPLICATION_AUTOMATION' && <Button variant="ghost" size="sm" onClick={() => retry.mutate(t.id)}>Try again</Button>}</li>))}</ul> : <p>No tasks yet.</p>}
      </Query>
    </Panel>
  );
}

function Data() {
  const query = useGet<DataExport[]>('/data/exports', { refetchInterval: (d) => (d?.some((e) => e.status === 'PENDING') ? 2000 : false) });
  const start = useAction(() => api.post('/data/exports'), { refresh: ['data'], success: 'Preparing your export' });
  const [password, setPassword] = useState('');
  const remove = useAction(() => api.post<{ jobs: number; applications: number }>('/data/delete-job-search', { password }), { refresh: ['jobs', 'applications', 'calendar', 'email', 'dashboard', 'tasks', 'notifications'], success: (r) => `Deleted ${r.jobs} jobs and ${r.applications} applications`, onDone: () => setPassword('') });
  return (
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <Panel title="Export your data" action={<Button variant="outline" busy={start.isPending} onClick={() => start.mutate(undefined)}>Create export</Button>}>
        <p className="text-muted-foreground">One JSON file with everything except passwords, access keys and the resume files. It is kept for 7 days.</p>
        <Query query={query} rows={1}>{(list) => <ul className="mt-2 divide-y">{list.map((e) => <li key={e.id} className="flex items-center justify-between gap-3 py-2"><span className="figure">{formatDateTime(e.createdAt)}</span>{e.status === 'COMPLETED' ? <Button size="sm" variant="outline" onClick={() => void download(`/data/exports/${e.id}/file`, 'careerpilot-export.json')}>Download{e.sizeBytes ? ` (${Math.ceil(e.sizeBytes / 1024)} KB)` : ''}</Button> : <Badge tone="info">Preparing</Badge>}</li>)}</ul>}</Query>
      </Panel>
      <Panel title="Delete the job search">
        <p className="mb-3">This deletes every job, application, calendar event and email record. Your account, profile, resumes, preferences and AI spending stay. It cannot be undone.</p>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); remove.mutate(undefined); }}><Field label="Your password"><Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field><Button type="submit" variant="destructive" busy={remove.isPending}>Delete job search</Button></form>
      </Panel>
    </div>
  );
}
