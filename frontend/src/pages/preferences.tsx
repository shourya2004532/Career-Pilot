import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '@/api/client';
import { useAction, useGet } from '@/api/hooks';
import type { AutomationMode, Health, HostPermission, JobSource, Preferences, SavedAnswer, SourceType } from '@/api/types';
import { Confirm } from '@/components/confirm';
import { CheckGroup, Field, TagInput } from '@/components/field';
import { PageHeader } from '@/components/layout';
import { Empty, Note, Query } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Panel } from '@/components/ui/panel';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { timeAgo } from '@/lib/utils';
import { EMPLOYMENT_OPTIONS, WORK_MODE_OPTIONS } from './profile';

const WEIGHTS = [['weightSkills', 'Skills'], ['weightExperience', 'Experience'], ['weightRole', 'Role'], ['weightLocation', 'Location'], ['weightSalary', 'Salary']] as const;

export function PreferencesPage() {
  const query = useGet<Preferences>('/preferences');
  const [params, setParams] = useSearchParams();
  return (
    <>
      <PageHeader title="Preferences" intro="What to look for, where to look, and how much CareerPilot may do by itself." />
      <Query query={query}>
        {(p) => (
          <Tabs value={params.get('tab') ?? 'search'} onValueChange={(tab) => setParams({ tab }, { replace: true })}>
            <TabsList aria-label="Preference sections"><TabsTrigger value="search">Search</TabsTrigger><TabsTrigger value="sources">Job sources</TabsTrigger><TabsTrigger value="matching">Matching</TabsTrigger><TabsTrigger value="automation">Automation</TabsTrigger></TabsList>
            <TabsContent value="search"><SearchForm p={p} /></TabsContent>
            <TabsContent value="sources"><Sources p={p} /></TabsContent>
            <TabsContent value="matching"><Matching p={p} /></TabsContent>
            <TabsContent value="automation"><Automation p={p} /></TabsContent>
          </Tabs>
        )}
      </Query>
    </>
  );
}

/** Holds only what was changed, so a background refresh cannot undo typing. */
function useDraft(p: Preferences) {
  const [changes, setChanges] = useState<Partial<Preferences>>({});
  const save = useAction(() => api.patch<Preferences>('/preferences', changes), { refresh: ['preferences', 'dashboard'], success: 'Preferences saved', onDone: () => setChanges({}) });
  const dirty = Object.keys(changes).length > 0;
  return {
    v: { ...p, ...changes }, dirty, save,
    set: <K extends keyof Preferences>(key: K, value: Preferences[K]) => setChanges((c) => ({ ...c, [key]: value })),
    number: (key: keyof Preferences, e: React.ChangeEvent<HTMLInputElement>) => setChanges((c) => ({ ...c, [key]: e.target.value === '' ? null : Number(e.target.value) })),
  };
}
const SaveBar = ({ d, invalid, inPanel }: { d: ReturnType<typeof useDraft>; invalid?: string; inPanel?: boolean }) => (
  <div className={inPanel ? 'mt-4 flex items-center gap-3' : 'sticky bottom-0 flex items-center gap-3 bg-background/95 py-3'}><Button disabled={!d.dirty || Boolean(invalid)} busy={d.save.isPending} onClick={() => d.save.mutate(undefined)}>Save preferences</Button>{invalid && <span role="alert" className="text-destructive">{invalid}</span>}</div>
);

function SearchForm({ p }: { p: Preferences }) {
  const d = useDraft(p);
  const { v, set } = d;
  const tags = (key: 'roles' | 'keywords' | 'locations' | 'preferredCompanies' | 'excludedCompanies' | 'excludedKeywords', label: string, hint?: string) => <Field label={label} hint={hint}><TagInput value={v[key]} onChange={(x) => set(key, x)} /></Field>;
  return (
    <>
      <Panel title="What you want">
        <div className="grid gap-5 sm:grid-cols-2">
          {tags('roles', 'Roles', 'For example: Backend engineer. A job must fit a role or keyword to be kept.')}{tags('keywords', 'Keywords', 'For example: Node.js')}
          {tags('locations', 'Locations', 'Cities, or "Remote"')}{tags('preferredCompanies', 'Companies you like', 'Their jobs get 5 extra points.')}
          <Field label={`Lowest yearly salary (${v.salaryCurrency})`} hint="Jobs that state less than 80% of this are left out."><Input type="number" min={0} value={v.salaryMin ?? ''} onChange={(e) => d.number('salaryMin', e)} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Experience asked for, from"><Input type="number" min={0} max={60} value={v.experienceMin ?? ''} onChange={(e) => d.number('experienceMin', e)} /></Field>
            <Field label="to (years)" hint="Jobs outside this range are left out."><Input type="number" min={0} max={60} value={v.experienceMax ?? ''} onChange={(e) => d.number('experienceMax', e)} /></Field>
          </div>
          <CheckGroup legend="Where you want to work" options={WORK_MODE_OPTIONS} value={v.workModes} onChange={(x) => set('workModes', x)} hint="Choose none to see all." />
          <CheckGroup legend="Employment type" options={EMPLOYMENT_OPTIONS} value={v.employmentTypes} onChange={(x) => set('employmentTypes', x)} hint="Choose none to see all." />
        </div>
      </Panel>
      <Panel title="What to leave out" className="mt-5"><div className="grid gap-5 sm:grid-cols-2">{tags('excludedCompanies', 'Companies')}{tags('excludedKeywords', 'Words in the job text', 'For example: night shift')}</div></Panel>
      <SaveBar d={d} />
    </>
  );
}

function Sources({ p }: { p: Preferences }) {
  const query = useGet<{ sources: JobSource[]; types: SourceType[] }>('/job-sources');
  const d = useDraft(p);
  const [form, setForm] = useState({ type: 'GREENHOUSE', name: '', identifier: '' });
  const add = useAction(() => api.post('/job-sources', { ...form, name: form.name || 'Adzuna' }), { refresh: ['job-sources', 'dashboard'], success: 'Source added', onDone: () => setForm({ ...form, name: '', identifier: '' }) });
  const toggle = useAction((s: JobSource) => api.patch(`/job-sources/${s.id}`, { enabled: !s.enabled }), { refresh: ['job-sources'] });
  const remove = useAction((id: string) => api.delete(`/job-sources/${id}`), { refresh: ['job-sources', 'dashboard'], success: 'Source removed. Its jobs stay in your list.' });
  const test = useAction((id: string) => api.post<{ ok: boolean; count: number; message: string | null }>(`/job-sources/${id}/test`), { success: (r) => (r.ok ? `It works: ${r.count} jobs found` : `It does not work: ${r.message}`) });
  return (
    <Query query={query}>
      {({ sources, types }) => {
        const type = types.find((t) => t.type === form.type)!;
        const usable = types.filter((t) => t.availability !== 'restricted');
        return (
          <div className="space-y-5">
            <Panel title="Your sources">
              {sources.length === 0 && <Empty title="No source yet">Add a company board below. CareerPilot then searches it for you.</Empty>}
              <ul className="divide-y">
                {sources.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-3 py-3">
                    <Switch checked={s.enabled} onCheckedChange={() => toggle.mutate(s)} aria-label={`Search ${s.name}`} />
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="font-semibold">{s.name} <Badge>{types.find((t) => t.type === s.type)?.label}</Badge></p>
                      <p className="truncate text-sm text-muted-foreground">{s.identifier}{s.lastRunAt ? ` Last searched ${timeAgo(s.lastRunAt)}: ${s.lastCount ?? 0} open, ${s._count.jobs} kept.` : ' Not searched yet.'}</p>
                      {s.lastError && <p className="text-sm text-destructive">{s.lastError}</p>}
                    </div>
                    <Button variant="outline" size="sm" busy={test.isPending && test.variables === s.id} onClick={() => test.mutate(s.id)}>Test</Button>
                    <Confirm title={`Remove ${s.name}?`} description="CareerPilot stops searching it. Jobs that were already found stay." action="Remove source" onConfirm={() => remove.mutate(s.id)} trigger={<Button variant="ghost" size="icon" aria-label={`Remove ${s.name}`}><Trash2 /></Button>} />
                  </li>
                ))}
              </ul>
            </Panel>
            <Panel title="Add a source">
              <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined); }}>
                <Field label="Kind" hint={type.help}><Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>{usable.map((t) => <option key={t.type} value={t.type} disabled={t.availability === 'needs-configuration'}>{t.label}{t.availability === 'needs-configuration' ? ' (needs setup on the server)' : ''}</option>)}</Select></Field>
                {type.identifierLabel && <Field label="Company or site name"><Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>}
                {type.identifierLabel && <Field label={type.identifierLabel}><Input required value={form.identifier} onChange={(e) => setForm({ ...form, identifier: e.target.value })} /></Field>}
                <div className="self-end"><Button type="submit" busy={add.isPending}>Add source</Button></div>
              </form>
            </Panel>
            <Panel title="Sites that cannot be searched automatically">
              <dl className="space-y-2">{types.filter((t) => t.availability === 'restricted').map((t) => <div key={t.type}><dt className="font-semibold">{t.label}</dt><dd className="text-muted-foreground">{t.help}</dd></div>)}</dl>
            </Panel>
            <Panel title="Schedule">
              <div className="flex flex-wrap items-end gap-5">
                <label className="flex min-h-10 items-center gap-3"><Switch checked={d.v.discoveryEnabled} onCheckedChange={(x) => d.set('discoveryEnabled', x)} />Search automatically</label>
                <Field label="Hours between searches"><Input type="number" min={1} max={168} className="w-32" value={d.v.discoveryIntervalHours} onChange={(e) => d.number('discoveryIntervalHours', e)} /></Field>
              </div>
              <SaveBar d={d} inPanel />
            </Panel>
          </div>
        );
      }}
    </Query>
  );
}

function Matching({ p }: { p: Preferences }) {
  const d = useDraft(p);
  const total = WEIGHTS.reduce((n, [k]) => n + (d.v[k] ?? 0), 0);
  const rematch = useAction(() => api.post<{ jobs: number }>('/jobs/rematch'), { success: (r) => `Scoring ${r.jobs} jobs again` });
  return (
    <>
      <Panel title="What counts in the score">
        <p className="mb-4 max-w-prose text-muted-foreground">Facts that a job does not state are left out of its score, and the other parts count more.</p>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">{WEIGHTS.map(([k, label]) => <Field key={k} label={`${label} %`}><Input type="number" min={0} max={100} value={d.v[k] ?? ''} onChange={(e) => d.number(k, e)} /></Field>)}</div>
        <p className="mt-3">Total: <span className="figure font-semibold">{total}</span> of 100</p>
      </Panel>
      <Panel title="Limits" className="mt-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Good match from" hint="Used on the dashboard and for notifications."><Input type="number" min={0} max={100} value={d.v.minMatchScore ?? ''} onChange={(e) => d.number('minMatchScore', e)} /></Field>
          <Field label="Ask AI about jobs from" hint="Lower values cost more. Jobs below this are scored by rules only."><Input type="number" min={0} max={100} value={d.v.aiMatchThreshold ?? ''} onChange={(e) => d.number('aiMatchThreshold', e)} /></Field>
        </div>
      </Panel>
      <SaveBar d={d} invalid={total === 100 ? undefined : 'The five parts must add up to 100.'} />
      <Button variant="outline" busy={rematch.isPending} onClick={() => rematch.mutate(undefined)}>Score all jobs again</Button>
    </>
  );
}

const MODES: { value: AutomationMode; title: string; text: string }[] = [
  { value: 'MANUAL', title: 'Manual', text: 'CareerPilot prepares a resume and cover letter. You apply on the site yourself.' },
  { value: 'ASSISTED', title: 'Assisted', text: 'It also reads the form on sites you allow and drafts the answers. Nothing is sent until you approve it.' },
  { value: 'AUTOMATIC', title: 'Automatic', text: 'It sends applications for strong matches on sites you allow, but stops at any question that only you can answer.' },
];

function Automation({ p }: { p: Preferences }) {
  const health = useGet<Health>('/health/details');
  const hosts = useGet<HostPermission[]>('/preferences/hosts');
  const answers = useGet<SavedAnswer[]>('/preferences/answers');
  const d = useDraft(p);
  const [mode, setMode] = useState<AutomationMode>(p.automationMode);
  const [agreed, setAgreed] = useState(false);
  const [form, setForm] = useState({ host: '', level: 'FILL', basis: '', confirmed: false });
  const saveMode = useAction(() => api.put('/preferences/automation-mode', { mode, confirmAutomatic: agreed }), { refresh: ['preferences', 'dashboard', 'applications'], success: 'Mode saved', onDone: () => setAgreed(false) });
  const allow = useAction(() => api.post('/preferences/hosts', form), { refresh: ['preferences', 'applications'], success: 'Site allowed', onDone: () => setForm({ host: '', level: 'FILL', basis: '', confirmed: false }) });
  const removeHost = useAction((id: string) => api.delete(`/preferences/hosts/${id}`), { refresh: ['preferences', 'applications'], success: 'Site removed' });
  const removeAnswer = useAction((id: string) => api.delete(`/preferences/answers/${id}`), { refresh: ['preferences'], success: 'Answer removed' });
  return (
    <div className="space-y-5">
      {health.data && !health.data.automationEnabled && <Note tone="warn" title="Form automation is turned off on the server">You can set everything up here. Forms are opened only after AUTOMATION_ENABLED is set to true on the backend.</Note>}
      <Panel title="How much CareerPilot may do">
        <fieldset className="grid gap-3 md:grid-cols-3"><legend className="sr-only">Mode</legend>
          {MODES.map((m) => (
            <label key={m.value} className={`flex cursor-pointer gap-3 rounded-md border-2 p-3 ${mode === m.value ? 'border-primary bg-info-soft' : 'border-border'}`}>
              <input type="radio" name="mode" className="mt-1 size-4 accent-primary" checked={mode === m.value} onChange={() => setMode(m.value)} />
              <span><span className="block font-semibold">{m.title}</span><span className="text-sm">{m.text}</span></span>
            </label>
          ))}
        </fieldset>
        {mode === 'AUTOMATIC' && p.automationMode !== 'AUTOMATIC' && <label className="mt-4 flex items-start gap-2"><input type="checkbox" className="mt-1 size-4 accent-primary" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />CareerPilot may send applications in my name without asking me first, within the limits below.</label>}
        <Button className="mt-4" disabled={mode === p.automationMode || (mode === 'AUTOMATIC' && !agreed)} busy={saveMode.isPending} onClick={() => saveMode.mutate(undefined)}>Save mode</Button>
      </Panel>
      <Panel title="Limits">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Most applications a day"><Input type="number" min={1} max={50} value={d.v.maxApplicationsPerDay ?? ''} onChange={(e) => d.number('maxApplicationsPerDay', e)} /></Field>
          <Field label="Lowest score for automatic applications"><Input type="number" min={0} max={100} value={d.v.autoApplyMinScore ?? ''} onChange={(e) => d.number('autoApplyMinScore', e)} /></Field>
        </div>
        <SaveBar d={d} inPanel />
      </Panel>
      <Panel title="Sites you allow">
        <p className="mb-3 max-w-prose text-muted-foreground">Many sites forbid automated applications. Read a site’s terms before you add it. LinkedIn, Indeed, Naukri, Wellfound, Glassdoor and ZipRecruiter cannot be added.</p>
        <Query query={hosts} rows={1}>{(list) => <ul className="divide-y">{list.map((h) => (
          <li key={h.id} className="flex flex-wrap items-center gap-3 py-2"><span className="font-semibold">{h.host}</span><Badge tone={h.level === 'SUBMIT' ? 'warn' : 'info'}>{h.level === 'SUBMIT' ? 'Fill and send' : 'Fill only'}</Badge><span className="min-w-0 flex-1 text-sm text-muted-foreground">{h.basis}</span><Button variant="ghost" size="icon" aria-label={`Remove ${h.host}`} onClick={() => removeHost.mutate(h.id)}><Trash2 /></Button></li>
        ))}</ul>}</Query>
        <form className="mt-3 grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); allow.mutate(undefined); }}>
          <Field label="Site" hint="The host in the address, for example careers.example.com"><Input required value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} /></Field>
          <Field label="CareerPilot may"><Select value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value })}><option value="FILL">Read and fill forms, but not send them</option><option value="SUBMIT">Fill and send forms</option></Select></Field>
          <Field label="Why this is permitted" hint="For your own records"><Input required value={form.basis} onChange={(e) => setForm({ ...form, basis: e.target.value })} /></Field>
          <label className="flex items-start gap-2 self-center"><input type="checkbox" required className="mt-1 size-4 accent-primary" checked={form.confirmed} onChange={(e) => setForm({ ...form, confirmed: e.target.checked })} />I checked the site’s terms, and they permit this.</label>
          <div><Button type="submit" variant="outline" busy={allow.isPending}>Allow site</Button></div>
        </form>
      </Panel>
      <Panel title="Saved answers">
        <Query query={answers} rows={1}>{(list) => list.length ? <ul className="divide-y">{list.map((a) => (
          <li key={a.id} className="flex items-start gap-3 py-2"><div className="min-w-0 flex-1"><p className="font-medium">{a.question}</p><p className="text-muted-foreground">{a.answer}</p></div><Button variant="ghost" size="icon" aria-label={`Remove the answer to ${a.question}`} onClick={() => removeAnswer.mutate(a.id)}><Trash2 /></Button></li>
        ))}</ul> : <p className="text-muted-foreground">When you answer a form question, you can save the answer. It is used again only for exactly the same question.</p>}</Query>
      </Panel>
    </div>
  );
}
