import { ExternalLink, Plus, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '@/api/client';
import { useAction, useBackgroundTask, useGet } from '@/api/hooks';
import type { JobDetails, JobSummary, MatchCategory, Page } from '@/api/types';
import { Field } from '@/components/field';
import { PageHeader } from '@/components/layout';
import { Pager } from '@/components/pager';
import { Empty, Note, Query } from '@/components/states';
import { Score, Strip } from '@/components/strip';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { scoreColor, TONE } from '@/lib/status';
import { cn, isWebUrl, salaryRange, sentence, timeAgo } from '@/lib/utils';
import { EMPLOYMENT_OPTIONS, WORK_MODE_OPTIONS } from './profile';

const FILTERS = ['search', 'location', 'workMode', 'employmentType', 'minScore', 'status', 'saved', 'sort', 'page'] as const;

export function JobsPage() {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const set = (changes: Record<string, string>) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    for (const [k, v] of Object.entries(changes)) if (v) next.set(k, v); else next.delete(k);
    if (!('page' in changes) && !('job' in changes)) next.delete('page');
    return next;
  }, { replace: true });
  const q = new URLSearchParams(FILTERS.flatMap((k) => (get(k) ? [[k, get(k)]] : [])));
  const query = useGet<Page<JobSummary>>(`/jobs?${q.toString()}`, { keep: true, refetchInterval: (d) => (d?.items.some((j) => !j.match && j.status === 'ACTIVE') ? 4000 : false) });
  const discover = useBackgroundTask(() => api.post<{ taskId: string }>('/jobs/discover'), {
    refresh: ['jobs', 'job-sources'],
    done: (t) => { const r = t.result as { created: number; found: number; failures: unknown[] }; return `Search finished: ${r.created} new of ${r.found} jobs${r.failures.length ? `. ${r.failures.length} source(s) failed, see Preferences` : ''}`; },
  });
  const selected = get('job') || null;
  const filtered = FILTERS.some((k) => !['sort', 'page'].includes(k) && get(k));
  return (
    <>
      <PageHeader title="Jobs"><AddJob /><Button busy={discover.running} onClick={() => discover.start()}><RefreshCw />{discover.running ? 'Searching' : 'Search now'}</Button></PageHeader>
      <form role="search" className="mb-5 grid grid-cols-2 gap-3 rounded-lg bg-surface p-4 md:grid-cols-4 xl:grid-cols-7" onSubmit={(e) => e.preventDefault()}>
        <Field label="Search" className="col-span-2"><Input type="search" defaultValue={get('search')} placeholder="Title, company or text" onChange={(e) => set({ search: e.target.value })} /></Field>
        <Field label="Location"><Input defaultValue={get('location')} onChange={(e) => set({ location: e.target.value })} /></Field>
        <Field label="Work mode"><Select value={get('workMode')} onChange={(e) => set({ workMode: e.target.value })}><option value="">All</option>{WORK_MODE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></Field>
        <Field label="Type"><Select value={get('employmentType')} onChange={(e) => set({ employmentType: e.target.value })}><option value="">All</option>{EMPLOYMENT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></Field>
        <Field label="Show"><Select value={get('saved') === 'true' ? 'saved' : get('status')} onChange={(e) => set(e.target.value === 'saved' ? { saved: 'true', status: '' } : { saved: '', status: e.target.value })}><option value="">Open jobs</option><option value="saved">In your tracker</option><option value="DISMISSED">Dismissed</option><option value="EXPIRED">Closed</option></Select></Field>
        <Field label="Sort by"><Select value={get('sort')} onChange={(e) => set({ sort: e.target.value })}><option value="">Best match</option><option value="newest">Newest found</option><option value="posted">Newest posted</option></Select></Field>
      </form>
      <Query query={query} rows={6}>
        {(d) => d.items.length === 0 ? (
          filtered ? <Empty title="No job fits these filters" action={<Button variant="outline" onClick={() => setParams({})}>Clear filters</Button>} />
            : <Empty title="No jobs yet" action={<><Button asChild variant="outline"><Link to="/preferences?tab=sources">Add a job source</Link></Button><AddJob /></>}>Add a company board and your roles, then search. You can also paste a job from any site, such as LinkedIn or Naukri.</Empty>
        ) : (
          <div className={cn('grid items-start gap-5', selected && 'lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]')}>
            <div className={cn(selected && 'max-lg:hidden')}>
              <p className="mb-2 text-muted-foreground">{d.total} {d.total === 1 ? 'job' : 'jobs'}</p>
              <ul className="space-y-2">{d.items.map((j) => <JobStrip key={j.id} j={j} selected={j.id === selected} compact={Boolean(selected)} onOpen={() => set({ job: j.id })} />)}</ul>
              <Pager {...d} onPage={(p) => set({ page: String(p) })} />
            </div>
            {selected && <JobView id={selected} onClose={() => set({ job: '' })} />}
          </div>
        )}
      </Query>
    </>
  );
}

function JobStrip({ j, selected, compact, onOpen }: { j: JobSummary; selected: boolean; compact: boolean; onOpen: () => void }) {
  const salary = salaryRange(j.salaryMin, j.salaryMax, j.salaryCurrency);
  return (
    <li>
      <button type="button" className="block w-full text-left" onClick={onOpen} aria-current={selected || undefined}>
        <Strip holder={scoreColor(j.match?.score)} className={cn('hover:bg-info-soft', selected && 'border-primary bg-info-soft')}>
          <Score value={j.match?.score} />
          <div className="strip-field flex-1">
            <span className="block truncate font-semibold">{j.title}</span>
            <span className="block truncate text-muted-foreground">{j.company}</span>
            {j.application && <Badge tone={TONE[j.application.status]} className="mt-1">{sentence(j.application.status)}</Badge>}
          </div>
          {!compact && <div className="strip-field hidden w-52 shrink-0 md:block"><span className="block truncate">{j.location ?? 'Location not stated'}</span><span className="text-sm text-muted-foreground">{j.workMode ? sentence(j.workMode) : ''}</span></div>}
          {!compact && <div className="strip-field figure hidden w-40 shrink-0 lg:block"><span className="block">{salary ?? <span className="text-muted-foreground">Pay not stated</span>}</span><span className="text-sm text-muted-foreground">{timeAgo(j.postedAt ?? j.firstSeenAt)}</span></div>}
        </Strip>
      </button>
    </li>
  );
}

const CATEGORIES: [MatchCategory, string][] = [['skills', 'Skills'], ['experience', 'Experience'], ['role', 'Role'], ['location', 'Location'], ['salary', 'Salary']];

function JobView({ id, onClose }: { id: string; onClose: () => void }) {
  const query = useGet<JobDetails>(`/jobs/${id}`, { refetchInterval: (j) => (j && !j.match ? 2500 : false) });
  const navigate = useNavigate();
  const save = useAction(() => api.post<{ id: string }>('/applications', { jobId: id }), { refresh: ['jobs', 'applications', 'dashboard'], success: 'Added to your tracker', onDone: (r) => void navigate(`/applications/${r.id}`) });
  const dismiss = useAction((status: 'ACTIVE' | 'DISMISSED') => api.patch(`/jobs/${id}/status`, { status }), { refresh: ['jobs', 'dashboard'], success: (_, s) => (s === 'DISMISSED' ? 'Dismissed. It will not come back in later searches.' : 'Back in your list'), onDone: onClose });
  const tailor = useBackgroundTask(() => api.post<{ taskId: string }>('/resumes/tailor', { jobId: id }), { refresh: ['resumes'], done: 'Tailored resume ready. Find it under Resumes.' });
  return (
    <article className="rounded-lg bg-surface p-5 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto">
      <Button variant="ghost" size="sm" className="-mt-1 mb-2 -ml-3" onClick={onClose}>Back to the list</Button>
      <Query query={query}>
        {(j) => (
          <div className="space-y-5">
            <header>
              <h2 className="text-2xl leading-tight font-bold">{j.title}</h2>
              <p className="text-lg">{j.company}</p>
              <p className="mt-1 text-muted-foreground">{[j.location, j.workMode && sentence(j.workMode), j.employmentType && sentence(j.employmentType), salaryRange(j.salaryMin, j.salaryMax, j.salaryCurrency), j.source?.name ? `from ${j.source.name}` : sentence(j.sourceType)].filter(Boolean).join(', ')}</p>
              {j.status === 'EXPIRED' && <div className="mt-2"><Note tone="warn">This job is no longer listed.</Note></div>}
            </header>
            <div className="flex flex-wrap gap-2">
              {j.application ? <Button asChild><Link to={`/applications/${j.application.id}`}>Open application</Link></Button> : <Button busy={save.isPending} onClick={() => save.mutate(undefined)}>Save to tracker</Button>}
              <Button variant="outline" busy={tailor.running} onClick={() => tailor.start()}>Tailor resume</Button>
              {isWebUrl(j.url) && <Button asChild variant="outline"><a href={j.url} target="_blank" rel="noopener noreferrer">View posting<ExternalLink aria-hidden /></a></Button>}
              {!j.application && <Button variant="ghost" busy={dismiss.isPending} onClick={() => dismiss.mutate(j.status === 'DISMISSED' ? 'ACTIVE' : 'DISMISSED')}>{j.status === 'DISMISSED' ? 'Bring back' : 'Dismiss'}</Button>}
            </div>
            {j.match ? (
              <section>
                <h3 className="mb-2">Why it scores {j.match.score}</h3>
                <p className="mb-3">{j.match.explanation}</p>
                <dl className="strip block" style={{ '--holder': scoreColor(j.match.score) } as React.CSSProperties}>
                  {CATEGORIES.map(([k, label]) => {
                    const c = j.match!.breakdown[k];
                    return <div key={k} className="flex items-baseline gap-3 border-b px-3 py-1.5 last:border-0"><dt className="w-24 shrink-0 font-medium">{label}</dt><dd className="figure w-8 shrink-0 text-right font-semibold">{c.score ?? '–'}</dd><dd className="text-sm text-muted-foreground">{c.note}</dd></div>;
                  })}
                </dl>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  <SkillList title="Skills you have" items={j.match.matchedSkills} tone="good" none="None of the named skills" /><SkillList title="Skills you lack" items={j.match.missingSkills} tone="warn" none="None" />
                  {j.match.strengths.length > 0 && <div><h3>Strengths</h3><ul className="list-disc pl-5">{j.match.strengths.map((s) => <li key={s}>{s}</li>)}</ul></div>}
                  {j.match.weaknesses.length > 0 && <div><h3>Weak points</h3><ul className="list-disc pl-5">{j.match.weaknesses.map((s) => <li key={s}>{s}</li>)}</ul></div>}
                </div>
                <p className="mt-2 text-sm text-muted-foreground">Scored {timeAgo(j.match.evaluatedAt)}{j.match.aiEvaluated ? ', with AI' : ', by rules'}.</p>
              </section>
            ) : <p role="status" className="text-muted-foreground">The score is being worked out.</p>}
            <section><h3 className="mb-1">Description</h3><div className="max-w-prose whitespace-pre-line">{j.description || 'The source gave no description.'}</div></section>
          </div>
        )}
      </Query>
    </article>
  );
}

const SkillList = ({ title, items, tone, none }: { title: string; items: string[]; tone: 'good' | 'warn'; none: string }) => (
  <div><h3 className="mb-1">{title}</h3>{items.length ? <ul className="flex flex-wrap gap-1.5">{items.map((s) => <li key={s}><Badge tone={tone}>{s}</Badge></li>)}</ul> : <p className="text-muted-foreground">{none}</p>}</div>
);

function AddJob() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const blank = { title: '', company: '', location: '', url: '', description: '' };
  const [f, setF] = useState(blank);
  const add = useAction(() => api.post<{ id: string }>('/jobs', f), { refresh: ['jobs', 'dashboard'], success: 'Job added', onDone: (r) => { setOpen(false); setF(blank); void navigate(`/jobs?job=${r.id}`); } });
  const bind = (k: keyof typeof blank) => ({ value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value }) });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline"><Plus />Add a job</Button></DialogTrigger>
      <DialogContent title="Add a job" description="Paste a job from any site. This is the way to use jobs from LinkedIn, Naukri, Indeed and Wellfound.">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined); }}>
          <Field label="Job title"><Input required {...bind('title')} /></Field>
          <Field label="Company"><Input required {...bind('company')} /></Field>
          <Field label="Location"><Input {...bind('location')} /></Field>
          <Field label="Link"><Input type="url" placeholder="https://" {...bind('url')} /></Field>
          <Field label="Description" hint="Skills, experience and salary are read from this text."><Textarea required rows={7} {...bind('description')} /></Field>
          <div className="flex justify-end"><Button type="submit" busy={add.isPending}>Add job</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
