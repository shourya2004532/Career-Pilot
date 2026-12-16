import { useState } from 'react';
import { api } from '@/api/client';
import { useAction, useGet } from '@/api/hooks';
import type { AiModel, AiStatus, AiUsage, Page } from '@/api/types';
import { Field } from '@/components/field';
import { PageHeader } from '@/components/layout';
import { Pager } from '@/components/pager';
import { Note, Query } from '@/components/states';
import { Badge, type Tone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Panel } from '@/components/ui/panel';
import { formatDate, formatDateTime, rupees, sentence, timeAgo } from '@/lib/utils';
import { BudgetMeter } from './dashboard';

const STATUS: Record<string, [string, Tone]> = { SUCCESS: ['Done', 'good'], FAILED: ['Failed', 'bad'], TIMEOUT: ['Timed out', 'bad'], CACHED: ['From cache, free', 'neutral'], BLOCKED: ['Over budget, not sent', 'warn'], RESERVED: ['Running', 'info'] };
const name = (type: string) => sentence(type.replaceAll('-', ' '));
const count = (n: number) => new Intl.NumberFormat('en-IN').format(n);

export function AiPage() {
  const query = useGet<AiStatus>('/ai/status');
  return <><PageHeader title="AI activity" intro="What the AI was asked, what it cost, and how much is left." /><Query query={query} rows={4}>{(s) => <div className="space-y-5"><Model s={s} /><Spending s={s} /><Usage /></div>}</Query></>;
}

function Model({ s }: { s: AiStatus }) {
  const test = useAction(() => api.post<{ endpoint: string }>('/ai/test'), { refresh: ['ai'], success: 'The model answered' });
  const price = s.prices.find((p) => p.model === s.model);
  return (
    <Panel title="Model" action={s.configured && <Button variant="outline" busy={test.isPending} onClick={() => test.mutate(undefined)}>Test connection</Button>}>
      {!s.configured && <Note tone="warn" title="AI is waiting for setup on the server">{s.keySet ? 'The API key is set. Now choose a model below and set AICREDITS_MODEL on the backend.' : 'Set AICREDITS_API_KEY and AICREDITS_MODEL on the backend.'} Until then, jobs are scored by rules, and resumes and letters are made from your profile without AI.</Note>}
      {s.model && (
        <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
          <div><dt className="text-muted-foreground">In use</dt><dd className="font-semibold break-all">{s.model}</dd></div>
          <div><dt className="text-muted-foreground">Last test</dt><dd>{price?.lastTestedAt ? <><Badge tone={price.lastTestOk ? 'good' : 'bad'}>{price.lastTestOk ? 'Working' : 'Failed'}</Badge> {timeAgo(price.lastTestedAt)}<span className="block text-sm">{price.lastTestMessage}</span></> : 'Not tested yet'}</dd></div>
          <div><dt className="text-muted-foreground">Price for a million tokens</dt><dd>{price ? <>{rupees(price.inputPerMillion)} in, {rupees(price.outputPerMillion)} out<span className="block text-sm text-muted-foreground">{price.source}{price.verifiedAt ? `, ${formatDate(price.verifiedAt)}` : ''}</span></> : 'Read from the catalogue at the first request'}</dd></div>
          <div><dt className="text-muted-foreground">Limits for one request</dt><dd>{count(s.limits.maxInputTokens)} tokens in, {count(s.limits.maxOutputTokens)} out, {s.limits.maxRetries} retries</dd></div>
        </dl>
      )}
      <div className="mt-4 space-y-3"><Models /><Price s={s} /></div>
    </Panel>
  );
}

function Models() {
  const [search, setSearch] = useState('');
  const [asked, setAsked] = useState<string | null>(null);
  const models = useGet<AiModel[]>(asked === null ? null : `/ai/models?search=${encodeURIComponent(asked)}`);
  return (
    <details><summary className="w-fit font-medium text-primary underline underline-offset-3">Find a model</summary>
      <form className="mt-3 flex max-w-md items-end gap-2" onSubmit={(e) => { e.preventDefault(); setAsked(search); }}><Field label="Part of its name" className="flex-1"><Input value={search} onChange={(e) => setSearch(e.target.value)} /></Field><Button type="submit" variant="outline" busy={models.isFetching}>List models</Button></form>
      {asked !== null && <div className="mt-3"><Query query={models}>{(list) => list.length ? (
        <div className="max-h-80 overflow-auto rounded-md border"><table className="w-full min-w-[32rem] text-left"><thead className="sticky top-0 bg-muted"><tr>{['Model ID', 'In, per million', 'Out, per million', 'Works with'].map((h) => <th key={h} scope="col" className="px-3 py-1.5 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y">{list.map((m) => <tr key={m.id}><td className="px-3 py-1.5 break-all">{m.id}</td><td className="figure px-3">{m.inputPerMillion === null ? '–' : rupees(m.inputPerMillion)}</td><td className="figure px-3">{m.outputPerMillion === null ? '–' : rupees(m.outputPerMillion)}</td><td className="px-3 text-sm">{[m.endpoints.some((e) => /chat[/_]completions/.test(e)) && 'chat completions', m.endpoints.some((e) => /responses/.test(e)) && 'responses'].filter(Boolean).join(', ')}</td></tr>)}</tbody></table></div>
      ) : <p>No usable model has that in its name.</p>}</Query><p className="mt-2 text-sm text-muted-foreground">Cheapest first, up to 50. Prices come from AICredits, before its currency buffer and fee. To change the model, set AICREDITS_MODEL on the backend.</p></div>}
    </details>
  );
}

function Price({ s }: { s: AiStatus }) {
  const [f, setF] = useState({ model: s.model ?? '', inputPerMillion: '', outputPerMillion: '' });
  const save = useAction(() => api.put('/ai/prices', f), { refresh: ['ai'], success: 'Price saved' });
  return (
    <details><summary className="w-fit font-medium text-primary underline underline-offset-3">Enter a price by hand</summary>
      <form className="mt-3 grid max-w-3xl items-end gap-3 sm:grid-cols-[2fr_1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <Field label="Model ID"><Input required value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} /></Field>
        <Field label="₹ in, per million"><Input required type="number" min={0} step="any" value={f.inputPerMillion} onChange={(e) => setF({ ...f, inputPerMillion: e.target.value })} /></Field>
        <Field label="₹ out, per million"><Input required type="number" min={0} step="any" value={f.outputPerMillion} onChange={(e) => setF({ ...f, outputPerMillion: e.target.value })} /></Field>
        <Button type="submit" variant="outline" busy={save.isPending}>Save price</Button>
      </form>
    </details>
  );
}

function Spending({ s }: { s: AiStatus }) {
  const failed = (s.month.byStatus.FAILED ?? 0) + (s.month.byStatus.TIMEOUT ?? 0);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel title="This month">
        <BudgetMeter spent={s.budget.spent} limit={s.budget.limit} resetsAt={s.budget.resetsAt} />
        {s.waitingTasks > 0 && <div className="mt-3"><Note tone="warn">{s.waitingTasks} {s.waitingTasks === 1 ? 'task waits' : 'tasks wait'} for more budget. Raise it, or they continue next month.</Note></div>}
        <BudgetForm key={`${s.budget.limit}-${s.budget.warnAtPercent}`} limit={s.budget.limit} warnAt={s.budget.warnAtPercent} />
        <p className="mt-3 text-sm text-muted-foreground">CareerPilot stops before this limit, by its own estimate. Estimates include {Math.round((s.limits.costMultiplier - 1) * 100)}% for currency and fees. Set a budget on the API key at AICredits as well.</p>
      </Panel>
      <Panel title="By purpose">
        {s.month.byType.length ? <table className="w-full text-left"><thead className="text-muted-foreground"><tr><th scope="col" className="font-medium">Purpose</th><th scope="col" className="text-right font-medium">Requests</th><th scope="col" className="text-right font-medium">Cost</th></tr></thead><tbody className="divide-y">{[...s.month.byType].sort((a, b) => b.cost - a.cost).map((t) => <tr key={t.requestType}><td className="py-1.5">{name(t.requestType)}</td><td className="figure text-right">{t.requests}</td><td className="figure text-right">{rupees(t.cost)}</td></tr>)}</tbody></table> : <p className="text-muted-foreground">No requests this month.</p>}
        {failed > 0 && <p className="mt-3">{failed} failed {failed === 1 ? 'request' : 'requests'} this month.</p>}
      </Panel>
    </div>
  );
}

export function BudgetForm({ limit, warnAt }: { limit: number; warnAt: number }) {
  const [f, setF] = useState({ monthlyLimit: String(limit), warnAtPercent: String(warnAt) });
  const save = useAction(() => api.put<{ released: number }>('/ai/budget', f), { refresh: ['ai', 'dashboard'], success: (r) => `Budget saved${r.released ? `. ${r.released} waiting tasks continue` : ''}` });
  return (
    <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      <Field label="Monthly budget (₹)"><Input className="w-36" type="number" min={0} required value={f.monthlyLimit} onChange={(e) => setF({ ...f, monthlyLimit: e.target.value })} /></Field>
      <Field label="Warn me at (%)"><Input className="w-28" type="number" min={1} max={100} required value={f.warnAtPercent} onChange={(e) => setF({ ...f, warnAtPercent: e.target.value })} /></Field>
      <Button type="submit" variant="outline" busy={save.isPending}>Save budget</Button>
    </form>
  );
}

function Usage() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const query = useGet<Page<AiUsage>>(`/ai/usage?page=${page}${status ? `&status=${status}` : ''}`, { keep: true });
  return (
    <Panel title="Requests" action={<label className="flex items-center gap-2">Show<Select className="w-52" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All requests</option>{Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</Select></label>}>
      <Query query={query}>
        {(d) => d.items.length ? <>
          <div className="overflow-x-auto"><table className="w-full min-w-[52rem] text-left"><thead className="border-b text-muted-foreground"><tr>{['Time', 'Purpose', 'Model', 'In', 'Out', 'Cost', 'Status'].map((h) => <th key={h} scope="col" className="py-2 pr-4 font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y">{d.items.map((u) => { const [label, tone] = STATUS[u.status] ?? [u.status, 'neutral']; return (
              <tr key={u.id}><td className="figure py-2 pr-4 whitespace-nowrap">{formatDateTime(u.createdAt)}</td><td className="pr-4">{name(u.requestType)}</td><td className="pr-4 break-all">{u.model}</td><td className="figure pr-4">{count(u.inputTokens)}</td><td className="figure pr-4">{count(u.outputTokens)}</td><td className="figure pr-4">{rupees(u.estimatedCost, 3)}</td><td><Badge tone={tone}>{label}</Badge>{u.errorMessage && <span className="block text-sm text-muted-foreground">{u.errorMessage}</span>}</td></tr>); })}</tbody></table></div>
          <Pager {...d} onPage={setPage} /></> : <p className="text-muted-foreground">No requests{status ? ' with this status' : ' yet'}.</p>}
      </Query>
    </Panel>
  );
}
