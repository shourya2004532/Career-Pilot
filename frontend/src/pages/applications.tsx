import { Columns3, Rows3 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { useGet } from '@/api/hooks';
import { APPLICATION_STATUSES, type ApplicationStatus, type ApplicationSummary, type Page } from '@/api/types';
import { Field } from '@/components/field';
import { PageHeader } from '@/components/layout';
import { Empty, Query } from '@/components/states';
import { useStatusChange } from '@/components/status-change';
import { Strip } from '@/components/strip';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { HOLDER, TONE } from '@/lib/status';
import { cn, formatDate, sentence, timeAgo } from '@/lib/utils';
import { useUi } from '@/stores/ui';

export function ApplicationsPage() {
  const { trackerView, setTrackerView } = useUi();
  const [search, setSearch] = useState('');
  const query = useGet<Page<ApplicationSummary>>(`/applications?pageSize=500${search ? `&search=${encodeURIComponent(search)}` : ''}`, { keep: true });
  return (
    <>
      <PageHeader title="Applications">
        <div role="group" aria-label="View" className="flex">
          <Button variant={trackerView === 'board' ? 'default' : 'outline'} className="rounded-r-none" aria-pressed={trackerView === 'board'} onClick={() => setTrackerView('board')}><Columns3 />Board</Button>
          <Button variant={trackerView === 'table' ? 'default' : 'outline'} className="rounded-l-none" aria-pressed={trackerView === 'table'} onClick={() => setTrackerView('table')}><Rows3 />Table</Button>
        </div>
      </PageHeader>
      <Field label="Search applications" className="mb-5 max-w-sm"><Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Title, company or note" /></Field>
      <Query query={query} rows={5}>
        {(d) => d.items.length === 0
          ? search ? <Empty title="No application fits this search" /> : <Empty title="Nothing tracked yet" action={<Button asChild><Link to="/jobs">Go to jobs</Link></Button>}>Save a job to the tracker, and its whole history is kept here.</Empty>
          : trackerView === 'board' ? <Board items={d.items} /> : <Table items={d.items} />}
      </Query>
    </>
  );
}

function Board({ items }: { items: ApplicationSummary[] }) {
  const change = useStatusChange();
  const [dragged, setDragged] = useState<ApplicationSummary | null>(null);
  const [over, setOver] = useState<ApplicationStatus | null>(null);
  const columns = APPLICATION_STATUSES.filter((s) => items.some((a) => a.status === s) || ['SAVED', 'READY_TO_APPLY', 'APPLIED', 'INTERVIEW', 'OFFER'].includes(s) || dragged?.nextStatuses.includes(s));
  const drop = (status: ApplicationStatus) => {
    if (dragged && dragged.status !== status) {
      if (dragged.nextStatuses.includes(status)) change.mutate({ id: dragged.id, status });
      else toast.error(`${sentence(dragged.status)} cannot move to ${sentence(status).toLowerCase()} directly. Open the application to correct its status.`);
    }
    setDragged(null);
    setOver(null);
  };
  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:px-6">
      <div className="flex min-w-max gap-3">
        {columns.map((s) => {
          const list = items.filter((a) => a.status === s);
          const allowed = dragged?.nextStatuses.includes(s);
          return (
            <section key={s} aria-label={`${sentence(s)}, ${list.length}`} className={cn('w-64 rounded-md bg-muted/70 p-2', over === s && allowed && 'outline-2 outline-primary', dragged && !allowed && dragged.status !== s && 'opacity-50')}
              onDragOver={(e) => { e.preventDefault(); setOver(s); }} onDragLeave={() => setOver(null)} onDrop={(e) => { e.preventDefault(); drop(s); }}>
              <h2 className="mb-2 flex items-center justify-between px-1 text-base">{sentence(s)}<span className="figure text-muted-foreground">{list.length}</span></h2>
              <ul className="min-h-16 space-y-2">
                {list.map((a) => (
                  <li key={a.id} draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', a.id); setDragged(a); }} onDragEnd={() => { setDragged(null); setOver(null); }}>
                    <Strip holder={HOLDER[a.status]} className="block cursor-grab">
                      <Link to={`/applications/${a.id}`} className="block px-3 pt-2 hover:underline" draggable={false}><span className="line-clamp-2 leading-snug font-semibold">{a.job.title}</span><span className="block truncate text-muted-foreground">{a.job.company}</span></Link>
                      {a.reviewReasons[0] && <p className="line-clamp-2 px-3 text-sm text-buff-foreground">{a.reviewReasons[0]}</p>}
                      <div className="flex items-center justify-between gap-2 px-3 pt-1 pb-2">
                        <span className="figure text-sm text-muted-foreground">{timeAgo(a.updatedAt)}</span>
                        {a.nextStatuses.length > 0 && (
                          <select aria-label={`Move ${a.job.title}, ${a.job.company}`} className="h-8 max-w-28 rounded-sm border border-border bg-surface px-1 text-sm" value="" onChange={(e) => change.mutate({ id: a.id, status: e.target.value as ApplicationStatus })}>
                            <option value="">Move to</option>{a.nextStatuses.map((n) => <option key={n} value={n}>{sentence(n)}</option>)}
                          </select>
                        )}
                      </div>
                    </Strip>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Table({ items }: { items: ApplicationSummary[] }) {
  const [status, setStatus] = useState('');
  const rows = status ? items.filter((a) => a.status === status) : items;
  return (
    <>
      <Field label="Status" className="mb-3 w-52"><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{APPLICATION_STATUSES.map((s) => <option key={s} value={s}>{sentence(s)}</option>)}</Select></Field>
      <div className="overflow-x-auto rounded-lg bg-surface">
        <table className="w-full min-w-[46rem] text-left">
          <thead className="border-b text-muted-foreground"><tr>{['Job', 'Status', 'Score', 'Applied', 'Resume', 'Last change'].map((h) => <th key={h} scope="col" className="px-4 py-2 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y">
            {rows.map((a) => (
              <tr key={a.id} className="hover:bg-info-soft">
                <th scope="row" className="px-4 py-2 font-normal"><Link to={`/applications/${a.id}`} className="font-semibold hover:underline">{a.job.title}</Link><span className="block text-muted-foreground">{a.job.company}</span></th>
                <td className="px-4 py-2"><Badge tone={TONE[a.status]}>{sentence(a.status)}</Badge></td>
                <td className="figure px-4 py-2 font-semibold">{a.job.match?.score ?? '–'}</td>
                <td className="figure px-4 py-2">{a.appliedAt ? formatDate(a.appliedAt) : '–'}</td>
                <td className="max-w-48 truncate px-4 py-2">{a.resumeVersion ? `${a.resumeVersion.resume.name} v${a.resumeVersion.version}` : '–'}</td>
                <td className="figure px-4 py-2">{timeAgo(a.updatedAt)}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-muted-foreground">No application has this status.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
