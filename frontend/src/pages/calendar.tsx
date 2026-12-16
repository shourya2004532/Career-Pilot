import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '@/api/client';
import { useAction, useGet } from '@/api/hooks';
import { type ApplicationSummary, type CalendarEvent, EVENT_TYPES, type EventType, type Page } from '@/api/types';
import { Confirm } from '@/components/confirm';
import { Field } from '@/components/field';
import { PageHeader } from '@/components/layout';
import { Note, Query } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { addDays, move, sameDay, visibleDays } from '@/lib/calendar';
import { EVENT_COLOR } from '@/lib/status';
import { cn, formatDate, formatTime, isWebUrl, sentence, toLocalInput } from '@/lib/utils';
import { useUi } from '@/stores/ui';

const REMINDERS = [['', 'No reminder'], ['15', '15 minutes before'], ['60', '1 hour before'], ['1440', '1 day before'], ['4320', '3 days before']] as const;
const INTERVIEWS: EventType[] = ['INTERVIEW', 'TECHNICAL_ROUND', 'HR_ROUND'];

export function CalendarPage() {
  const { calendarView: view, setCalendarView } = useUi();
  const [anchor, setAnchor] = useState(() => new Date());
  const [editing, setEditing] = useState<Date | null>(null);
  const [params, setParams] = useSearchParams();
  const openId = params.get('event');
  const days = visibleDays(anchor, view);
  const query = useGet<CalendarEvent[]>(`/calendar/events?from=${days[0]!.toISOString()}&to=${addDays(days.at(-1)!, 1).toISOString()}`, { keep: true });
  const open = (id: string | null) => setParams(id ? { event: id } : {}, { replace: true });
  const title = view === 'month' ? formatDate(anchor, { month: 'long', year: 'numeric' }) : `${formatDate(days[0]!, { day: 'numeric', month: 'short' })} to ${formatDate(days[6]!)}`;
  return (
    <>
      <PageHeader title="Calendar"><Button onClick={() => setEditing(new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000))}><Plus />Add event</Button></PageHeader>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon" aria-label={`Previous ${view}`} onClick={() => setAnchor(move(anchor, view, -1))}><ChevronLeft /></Button>
        <Button variant="outline" size="icon" aria-label={`Next ${view}`} onClick={() => setAnchor(move(anchor, view, 1))}><ChevronRight /></Button>
        <Button variant="outline" onClick={() => setAnchor(new Date())}>Today</Button>
        <h2 className="mx-2 flex-1 text-xl" aria-live="polite">{title}</h2>
        <div role="group" aria-label="View" className="flex">{(['month', 'week'] as const).map((v, i) => <Button key={v} variant={view === v ? 'default' : 'outline'} aria-pressed={view === v} className={i ? 'rounded-l-none' : 'rounded-r-none'} onClick={() => setCalendarView(v)}>{sentence(v)}</Button>)}</div>
      </div>
      <Query query={query} rows={6}>{(events) => <Grid days={days} events={events} month={view === 'month' ? anchor.getMonth() : null} onOpen={open} onAdd={setEditing} />}</Query>
      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>{editing && <DialogContent title="Add event"><EventForm start={editing} onDone={() => setEditing(null)} /></DialogContent>}</Dialog>
      <Dialog open={openId !== null} onOpenChange={(o) => !o && open(null)}>{openId && <DialogContent title="Event"><EventView id={openId} onClose={() => open(null)} /></DialogContent>}</Dialog>
    </>
  );
}

function Grid({ days, events, month, onOpen, onAdd }: { days: Date[]; events: CalendarEvent[]; month: number | null; onOpen: (id: string) => void; onAdd: (d: Date) => void }) {
  const today = new Date();
  return (
    <div className="grid overflow-hidden rounded-lg border bg-border md:grid-cols-7 md:gap-px">
      {days.slice(0, 7).map((d) => <div key={d.getDay()} aria-hidden className="hidden bg-muted px-2 py-1.5 text-sm font-medium md:block">{formatDate(d, { weekday: 'long' })}</div>)}
      {days.map((d) => {
        const list = events.filter((e) => sameDay(new Date(e.startsAt), d));
        const outside = month !== null && d.getMonth() !== month;
        return (
          <section key={d.toISOString()} aria-label={formatDate(d, { weekday: 'long', day: 'numeric', month: 'long' })} className={cn('group bg-surface p-1.5 max-md:border-b', month === null ? 'md:min-h-96' : 'md:min-h-28', outside && 'bg-background', !list.length && !sameDay(d, today) && 'max-md:hidden')}>
            <div className="flex items-center justify-between">
              <span className={cn('figure grid h-7 min-w-7 place-items-center rounded-sm px-1', sameDay(d, today) && 'bg-deep font-semibold text-white', outside && 'text-muted-foreground')}><span className="md:hidden">{formatDate(d, { weekday: 'short', day: 'numeric', month: 'short' })}</span><span className="max-md:hidden">{d.getDate()}</span></span>
              <button type="button" className="grid size-7 place-items-center rounded-sm opacity-0 group-hover:opacity-100 hover:bg-muted focus-visible:opacity-100" aria-label={`Add event on ${formatDate(d)}`} onClick={() => onAdd(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 10))}><Plus className="size-4" /></button>
            </div>
            <ul className="mt-1 space-y-1">
              {list.map((e) => (
                <li key={e.id}><button type="button" onClick={() => onOpen(e.id)} className={cn('block w-full rounded-sm border-l-4 bg-muted px-1.5 py-1 text-left text-sm leading-tight hover:bg-info-soft', ['COMPLETED', 'CANCELLED'].includes(e.status) && 'line-through opacity-70', e.status === 'NEEDS_CONFIRMATION' && 'bg-buff')} style={{ borderColor: EVENT_COLOR[e.type] }}>
                  {!e.allDay && <span className="figure font-semibold">{formatTime(e.startsAt)} </span>}{e.title}{e.status === 'NEEDS_CONFIRMATION' && <span className="block">Confirm the time</span>}
                </button></li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function EventView({ id, onClose }: { id: string; onClose: () => void }) {
  const query = useGet<CalendarEvent>(`/calendar/events/${id}`);
  const [edit, setEdit] = useState(false);
  const change = useAction((status: CalendarEvent['status']) => api.patch(`/calendar/events/${id}`, { status }), { refresh: ['calendar', 'dashboard', 'applications'], success: (_, s) => ({ COMPLETED: 'Marked as completed', CANCELLED: 'Marked as cancelled', SCHEDULED: 'Confirmed', NEEDS_CONFIRMATION: '' })[s] });
  const remove = useAction(() => api.delete(`/calendar/events/${id}`), { refresh: ['calendar', 'dashboard', 'applications'], success: 'Event deleted', onDone: onClose });
  return (
    <Query query={query}>
      {(e) => edit ? <EventForm event={e} onDone={() => setEdit(false)} /> : (
        <div className="space-y-4">
          <div><h3 className="text-lg">{e.title}</h3><p className="figure">{formatDate(e.startsAt, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}{!e.allDay && `, ${formatTime(e.startsAt)} to ${formatTime(e.endsAt)}`}</p><p className="mt-1 flex gap-2"><Badge>{sentence(e.type)}</Badge>{e.status !== 'SCHEDULED' && <Badge tone={e.status === 'NEEDS_CONFIRMATION' ? 'warn' : 'neutral'}>{sentence(e.status)}</Badge>}</p></div>
          {e.status === 'NEEDS_CONFIRMATION' && <Note tone="warn" title="Is this time right?" action={<div className="flex gap-2"><Button size="sm" onClick={() => change.mutate('SCHEDULED')}>Yes, confirm</Button><Button size="sm" variant="outline" className="text-foreground" onClick={() => setEdit(true)}>Change it</Button></div>}>{e.confirmReason}</Note>}
          {e.application && <p><Link className="text-primary underline underline-offset-3" to={`/applications/${e.application.id}`}>{e.application.job.title}, {e.application.job.company}</Link></p>}
          {isWebUrl(e.interview?.meetingUrl) && <p><a className="text-primary underline underline-offset-3" href={e.interview.meetingUrl} target="_blank" rel="noopener noreferrer">Join the meeting</a></p>}
          {e.location && e.location !== e.interview?.meetingUrl && <p>{e.location}</p>}
          {(e.interview?.round ?? e.interview?.interviewer) && <p>{[e.interview?.round, e.interview?.interviewer && `with ${e.interview.interviewer}`].filter(Boolean).join(' ')}</p>}
          {e.description && <p className="whitespace-pre-line">{e.description}</p>}
          {e.interview?.outcome && <p><span className="font-semibold">Outcome:</span> {e.interview.outcome}</p>}
          <div className="flex flex-wrap gap-2 border-t pt-4">
            {e.status !== 'COMPLETED' && <Button variant="outline" size="sm" onClick={() => change.mutate('COMPLETED')}>Mark completed</Button>}
            <Button variant="outline" size="sm" onClick={() => setEdit(true)}>Edit or reschedule</Button>
            {e.status !== 'CANCELLED' && <Button variant="ghost" size="sm" onClick={() => change.mutate('CANCELLED')}>Cancel event</Button>}
            <Confirm title="Delete this event?" description={e.title} action="Delete event" onConfirm={() => remove.mutate(undefined)} trigger={<Button variant="ghost" size="sm">Delete</Button>} />
          </div>
        </div>
      )}
    </Query>
  );
}

function EventForm({ event, start, onDone }: { event?: CalendarEvent; start?: Date; onDone: () => void }) {
  const applications = useGet<Page<ApplicationSummary>>('/applications?pageSize=500');
  const begin = event ? new Date(event.startsAt) : start!;
  const [f, setF] = useState({
    type: event?.type ?? ('INTERVIEW'), title: event?.title ?? '', startsAt: toLocalInput(begin), endsAt: toLocalInput(event?.endsAt ?? new Date(begin.getTime() + 3_600_000)), applicationId: event?.applicationId ?? '', location: event?.location ?? '',
    description: event?.description ?? '', reminderMinutes: event ? String(event.reminderMinutes ?? '') : '60', round: event?.interview?.round ?? '', interviewer: event?.interview?.interviewer ?? '', outcome: event?.interview?.outcome ?? '',
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((old) => {
    const next = { ...old, [k]: e.target.value };
    // Moving the start keeps the length.
    if (k === 'startsAt' && e.target.value) next.endsAt = toLocalInput(new Date(new Date(e.target.value).getTime() + new Date(old.endsAt).getTime() - new Date(old.startsAt).getTime()));
    return next;
  });
  const interview = INTERVIEWS.includes(f.type);
  const save = useAction(() => {
    const body = { ...f, startsAt: new Date(f.startsAt).toISOString(), endsAt: new Date(f.endsAt).toISOString(), applicationId: f.applicationId || null, reminderMinutes: f.reminderMinutes === '' ? null : Number(f.reminderMinutes), ...(event?.status === 'NEEDS_CONFIRMATION' ? { status: 'SCHEDULED' } : {}) };
    return event ? api.patch(`/calendar/events/${event.id}`, body) : api.post('/calendar/events', body);
  }, { refresh: ['calendar', 'dashboard', 'applications'], success: 'Event saved', onDone });
  const badEnd = new Date(f.endsAt) < new Date(f.startsAt);
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!badEnd) save.mutate(undefined); }}>
      <Field label="Kind"><Select value={f.type} onChange={set('type')}>{EVENT_TYPES.map((t) => <option key={t} value={t}>{sentence(t)}</option>)}</Select></Field>
      <Field label="Title"><Input required maxLength={200} value={f.title} onChange={set('title')} /></Field>
      <div className="grid gap-4 sm:grid-cols-2"><Field label="Starts"><Input type="datetime-local" required value={f.startsAt} onChange={set('startsAt')} /></Field><Field label="Ends" error={badEnd ? 'The end is before the start' : undefined}><Input type="datetime-local" required value={f.endsAt} onChange={set('endsAt')} /></Field></div>
      <Field label="Application"><Select value={f.applicationId} onChange={set('applicationId')}><option value="">None</option>{applications.data?.items.map((a) => <option key={a.id} value={a.id}>{a.job.title}, {a.job.company}</option>)}</Select></Field>
      {interview && f.applicationId && <div className="grid gap-4 sm:grid-cols-2"><Field label="Round"><Input value={f.round} onChange={set('round')} /></Field><Field label="Interviewer"><Input value={f.interviewer} onChange={set('interviewer')} /></Field>{event && <Field label="Outcome" className="sm:col-span-2"><Textarea value={f.outcome} onChange={set('outcome')} /></Field>}</div>}
      <Field label="Place or link"><Input value={f.location} onChange={set('location')} /></Field>
      <Field label="Details"><Textarea value={f.description} onChange={set('description')} /></Field>
      <Field label="Reminder"><Select value={f.reminderMinutes} onChange={set('reminderMinutes')}>{REMINDERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
      <div className="flex justify-end gap-2"><Button variant="outline" onClick={onDone}>Cancel</Button><Button type="submit" busy={save.isPending}>Save event</Button></div>
    </form>
  );
}
