import { Check, ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { useGet } from '@/api/hooks';
import type { Dashboard } from '@/api/types';
import { PageHeader } from '@/components/layout';
import { Empty, Note, Query } from '@/components/states';
import { Score, Strip } from '@/components/strip';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Panel } from '@/components/ui/panel';
import { EVENT_COLOR, HOLDER, scoreColor, TONE } from '@/lib/status';
import { formatDate, formatDateTime, rupees, sentence, timeAgo } from '@/lib/utils';

const STEPS: { key: keyof Dashboard['setup']; label: string; to: string }[] = [
  { key: 'profile', label: 'Add your name and skills', to: '/profile' }, { key: 'resume', label: 'Upload a resume', to: '/resumes' }, { key: 'preferences', label: 'Choose the roles you want', to: '/preferences' },
  { key: 'sources', label: 'Add a job source', to: '/preferences?tab=sources' }, { key: 'email', label: 'Connect Gmail', to: '/email' },
];
const ORIGIN: Record<string, string> = { USER: 'you', EMAIL: 'email', AUTOMATION: 'automation', SYSTEM: 'CareerPilot' };

export function DashboardPage() {
  const query = useGet<Dashboard>('/dashboard');
  return (
    <>
      <PageHeader title="Dashboard" />
      <Query query={query} rows={5}>{(d) => <Content d={d} />}</Query>
    </>
  );
}

function Content({ d }: { d: Dashboard }) {
  const open = STEPS.filter((s) => !d.setup[s.key]);
  const pipeline = [
    { label: 'Jobs found', value: d.jobs.discovered, note: `${d.jobs.newThisWeek} this week`, to: '/jobs' }, { label: 'Good matches', value: d.jobs.matched, note: `score ${d.jobs.minScore} or more`, to: `/jobs?minScore=${d.jobs.minScore}` },
    { label: 'Applied', value: d.applications.sent, note: `${d.applications.total} tracked`, to: '/applications' }, { label: 'Interviews', value: d.applications.interviewed, note: 'reached this stage', to: '/applications' },
    { label: 'Offers', value: d.applications.offered, note: 'received', to: '/applications' }, { label: 'Rejections', value: d.applications.rejected, note: 'closed', to: '/applications' },
  ];
  return (
    <div className="space-y-6">
      <Strip holder={HOLDER.APPLIED} className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6">
        {pipeline.map((p) => (
          <Link key={p.label} to={p.to} className="strip-field block hover:bg-info-soft max-xl:border-b">
            <span className="block">{p.label}</span>
            <span className="figure block text-4xl leading-tight font-semibold">{p.value}</span>
            <span className="block text-sm text-muted-foreground">{p.note}</span>
          </Link>
        ))}
      </Strip>

      {open.length > 0 && (
        <Panel title={open.length === STEPS.length ? 'Set up your search' : 'Finish setting up'}>
          <ul className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
            {STEPS.map((s) => (
              <li key={s.key} className="flex min-h-10 items-center gap-2">
                {d.setup[s.key]
                  ? <><Check className="size-4 text-success" aria-hidden /><span className="text-muted-foreground">{s.label}<span className="sr-only"> (done)</span></span></>
                  : <><ChevronRight className="size-4" aria-hidden /><Link className="text-primary underline underline-offset-3" to={s.to}>{s.label}</Link></>}
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {d.emailReviews > 0 && <Note tone="warn" title={`${d.emailReviews} ${d.emailReviews === 1 ? 'email needs' : 'emails need'} your decision`} action={<Button asChild variant="outline" size="sm"><Link to="/email?review=1">Review emails</Link></Button>}>CareerPilot was not sure enough to change a status.</Note>}

      <div className="grid gap-6 lg:grid-cols-2">
        <section>
          <h2 className="mb-2">Needs your review</h2>
          {d.reviews.length ? (
            <ul className="space-y-2">
              {d.reviews.map((r) => (
                <li key={r.id}><Link to={`/applications/${r.id}`} className="block"><Strip holder={HOLDER.PENDING_REVIEW} className="hover:bg-info-soft"><div className="strip-field">
                  <span className="block font-semibold">{r.job.title}, {r.job.company}</span><span className="line-clamp-2 text-sm text-muted-foreground">{r.reviewReasons[0] ?? 'Check the answers'}</span>
                </div></Strip></Link></li>
              ))}
            </ul>
          ) : <p className="text-muted-foreground">No application is waiting for you.</p>}
        </section>
        <section>
          <h2 className="mb-2">Coming up</h2>
          {d.upcoming.length ? (
            <ul className="space-y-2">
              {d.upcoming.map((e) => (
                <li key={e.id}><Link to={`/calendar?event=${e.id}`} className="block"><Strip holder={EVENT_COLOR[e.type]} className="hover:bg-info-soft">
                  <div className="strip-field figure w-36 shrink-0 font-semibold">{formatDateTime(e.startsAt)}</div>
                  <div className="strip-field flex-1">{e.title}{e.status === 'NEEDS_CONFIRMATION' && <Badge tone="warn" className="ml-2">Confirm the time</Badge>}</div>
                </Strip></Link></li>
              ))}
            </ul>
          ) : <p className="text-muted-foreground">No interviews or deadlines. <Link className="text-primary underline underline-offset-3" to="/calendar">Add one</Link></p>}
        </section>
        <section>
          <h2 className="mb-2">Best new matches</h2>
          {d.topMatches.length ? (
            <ul className="space-y-2">
              {d.topMatches.map((j) => (
                <li key={j.id}><Link to={`/jobs?job=${j.id}`} className="block"><Strip holder={scoreColor(j.match?.score)} className="hover:bg-info-soft">
                  <Score value={j.match?.score} /><div className="strip-field"><span className="block font-semibold">{j.title}</span><span className="text-sm text-muted-foreground">{[j.company, j.location].filter(Boolean).join(', ')}</span></div>
                </Strip></Link></li>
              ))}
            </ul>
          ) : <Empty title="No matches yet" action={<Button asChild variant="outline" size="sm"><Link to="/jobs">Go to jobs</Link></Button>}>Matches appear after a search finds jobs that score {d.jobs.minScore} or more.</Empty>}
        </section>
        <section>
          <h2 className="mb-2">Recent activity</h2>
          {d.activity.length ? (
            <ul>
              {d.activity.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b py-2 last:border-0">
                  <Badge tone={TONE[a.toStatus]}>{sentence(a.toStatus)}</Badge>
                  <Link to={`/applications/${a.application.id}`} className="min-w-0 flex-1 basis-48 truncate hover:underline">{a.application.job.title}, {a.application.job.company}</Link>
                  <span className="text-sm text-muted-foreground">{timeAgo(a.createdAt)} by {ORIGIN[a.origin] ?? a.origin}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-muted-foreground">Status changes appear here.</p>}
        </section>
      </div>

      <Panel title="AI spending this month" action={<Link className="text-primary underline underline-offset-3" to="/ai">See AI activity</Link>}>
        <BudgetMeter spent={d.aiBudget.spent} limit={d.aiBudget.limit} resetsAt={d.aiBudget.resetsAt} />
      </Panel>
    </div>
  );
}

export function BudgetMeter({ spent, limit, resetsAt }: { spent: number; limit: number; resetsAt: string }) {
  return (
    <div className="max-w-xl">
      <p><span className="figure text-2xl font-semibold">{rupees(spent)}</span> of {rupees(limit, 0)}</p>
      <progress className="my-1 h-2 w-full overflow-hidden rounded-full [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary" aria-label="Part of the AI budget that is used" max={limit || 1} value={limit ? Math.min(spent, limit) : 1} />
      <p className="text-sm text-muted-foreground">Estimated. Starts again on {formatDate(resetsAt)}.</p>
    </div>
  );
}
