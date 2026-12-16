import { zodResolver } from '@hookform/resolvers/zod';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Controller, type FieldValues, useForm } from 'react-hook-form';
import { z } from 'zod';
import { api } from '@/api/client';
import { useAction, useGet } from '@/api/hooks';
import { EMPLOYMENT_TYPES, type Profile, WORK_MODES } from '@/api/types';
import { Confirm } from '@/components/confirm';
import { CheckGroup, Field, TagInput } from '@/components/field';
import { PageHeader } from '@/components/layout';
import { Note, Query } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { Panel } from '@/components/ui/panel';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { sentence } from '@/lib/utils';

const options = <T extends string>(values: readonly T[]) => values.map((value) => ({ value, label: sentence(value) }));
export const WORK_MODE_OPTIONS = options(WORK_MODES);
export const EMPLOYMENT_OPTIONS = options(EMPLOYMENT_TYPES);

const url = z.union([z.literal(''), z.url('Enter a full address, starting with https://')]);
const number = z.string().regex(/^\d*(\.\d)?$/, 'Enter a number');
const schema = z.object({
  fullName: z.string().max(120), headline: z.string().max(160), email: z.union([z.literal(''), z.email('Enter an email address')]), phone: z.string().max(40), location: z.string().max(160), summary: z.string().max(2000),
  linkedinUrl: url, githubUrl: url, portfolioUrl: url, yearsExperience: number, experienceLevel: z.string().max(60), noticePeriodDays: number, salaryExpectationMin: number, salaryExpectationMax: number,
  achievements: z.array(z.string()), preferredRoles: z.array(z.string()), preferredCompanies: z.array(z.string()), preferredLocations: z.array(z.string()), workModes: z.array(z.enum(WORK_MODES)), employmentTypes: z.array(z.enum(EMPLOYMENT_TYPES)),
});
type Form = z.infer<typeof schema>;
const text = (v: string | number | null) => (v === null ? '' : String(v));

export function ProfilePage() {
  const query = useGet<Profile>('/profile');
  return (
    <>
      <PageHeader title="Profile" intro="Resumes, matches and form answers use only what is written here." />
      <Query query={query}>
        {(p) => (
          <>
            {!p.completeness.complete && <div className="mb-5"><Note tone="warn" title="Some facts are missing">{p.completeness.missing.join(', ')}. Applications stop for review until these are filled in.</Note></div>}
            <Tabs defaultValue="personal">
              <TabsList aria-label="Profile sections">
                <TabsTrigger value="personal">Personal</TabsTrigger>
                {SECTIONS.map((s) => <TabsTrigger key={s.key} value={s.key}>{s.title} <span className="figure text-muted-foreground">{p[s.key].length}</span></TabsTrigger>)}
              </TabsList>
              <TabsContent value="personal"><Personal profile={p} /></TabsContent>
              {SECTIONS.map((s) => <TabsContent key={s.key} value={s.key}><SectionList section={s} items={p[s.key] as unknown as Item[]} /></TabsContent>)}
            </Tabs>
          </>
        )}
      </Query>
    </>
  );
}

function Personal({ profile: p }: { profile: Profile }) {
  const { register, control, handleSubmit, reset, formState: { errors, isDirty } } = useForm<Form>({
    resolver: zodResolver(schema),
    values: {
      fullName: text(p.fullName), headline: text(p.headline), email: text(p.email), phone: text(p.phone), location: text(p.location), summary: text(p.summary), linkedinUrl: text(p.linkedinUrl), githubUrl: text(p.githubUrl), portfolioUrl: text(p.portfolioUrl),
      yearsExperience: p.yearsExperience === null ? '' : String(Number(p.yearsExperience)), experienceLevel: text(p.experienceLevel), noticePeriodDays: text(p.noticePeriodDays), salaryExpectationMin: text(p.salaryExpectationMin), salaryExpectationMax: text(p.salaryExpectationMax),
      achievements: p.achievements, preferredRoles: p.preferredRoles, preferredCompanies: p.preferredCompanies, preferredLocations: p.preferredLocations, workModes: p.workModes, employmentTypes: p.employmentTypes,
    },
    resetOptions: { keepDirtyValues: true },
  });
  const save = useAction((v: Form) => api.patch<Profile>('/profile', v), { refresh: ['profile', 'dashboard'], success: 'Profile saved', onDone: (_, v) => reset(v) });
  const e = (k: keyof Form) => errors[k]?.message;
  const list = (name: 'achievements' | 'preferredRoles' | 'preferredCompanies' | 'preferredLocations', label: string, hint?: string) => (
    <Controller control={control} name={name} render={({ field }) => <Field label={label} hint={hint}><TagInput value={field.value} onChange={field.onChange} /></Field>} />
  );
  return (
    <form className="space-y-5" onSubmit={(ev) => void handleSubmit((v) => save.mutate(v))(ev)} noValidate>
      <Panel title="About you">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" error={e('fullName')}><Input autoComplete="name" {...register('fullName')} /></Field>
          <Field label="Headline" hint="For example: Backend engineer" error={e('headline')}><Input {...register('headline')} /></Field>
          <Field label="Email" error={e('email')}><Input type="email" autoComplete="email" {...register('email')} /></Field>
          <Field label="Phone" error={e('phone')}><Input type="tel" autoComplete="tel" {...register('phone')} /></Field>
          <Field label="Location" error={e('location')}><Input {...register('location')} /></Field>
          <Field label="LinkedIn" error={e('linkedinUrl')}><Input type="url" placeholder="https://" {...register('linkedinUrl')} /></Field>
          <Field label="GitHub" error={e('githubUrl')}><Input type="url" placeholder="https://" {...register('githubUrl')} /></Field>
          <Field label="Portfolio" error={e('portfolioUrl')}><Input type="url" placeholder="https://" {...register('portfolioUrl')} /></Field>
          <Field label="Summary" className="sm:col-span-2" error={e('summary')}><Textarea {...register('summary')} /></Field>
          <div className="sm:col-span-2">{list('achievements', 'Achievements')}</div>
        </div>
      </Panel>
      <Panel title="Work preferences">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Years of experience" error={e('yearsExperience')}><Input inputMode="decimal" {...register('yearsExperience')} /></Field>
          <Field label="Experience level" hint="For example: mid level" error={e('experienceLevel')}><Input {...register('experienceLevel')} /></Field>
          <Field label="Notice period (days)" error={e('noticePeriodDays')}><Input inputMode="numeric" {...register('noticePeriodDays')} /></Field>
          <div className="hidden sm:block" />
          <Field label={`Lowest yearly salary (${p.salaryCurrency})`} error={e('salaryExpectationMin')}><Input inputMode="numeric" {...register('salaryExpectationMin')} /></Field>
          <Field label={`Hoped-for yearly salary (${p.salaryCurrency})`} error={e('salaryExpectationMax')}><Input inputMode="numeric" {...register('salaryExpectationMax')} /></Field>
          {list('preferredRoles', 'Preferred roles')}{list('preferredLocations', 'Preferred locations')}{list('preferredCompanies', 'Preferred companies')}
          <div className="space-y-4">
            <Controller control={control} name="workModes" render={({ field }) => <CheckGroup legend="Where you want to work" options={WORK_MODE_OPTIONS} value={field.value} onChange={field.onChange} />} />
            <Controller control={control} name="employmentTypes" render={({ field }) => <CheckGroup legend="Employment type" options={EMPLOYMENT_OPTIONS} value={field.value} onChange={field.onChange} />} />
          </div>
        </div>
      </Panel>
      <div className="sticky bottom-0 -mx-1 flex items-center gap-3 bg-background/95 px-1 py-3">
        <Button type="submit" busy={save.isPending} disabled={!isDirty}>Save profile</Button>
        {isDirty && <span className="text-muted-foreground">You have unsaved changes.</span>}
      </div>
    </form>
  );
}

// ------------------------------------------------------------ entries

type Item = { id: string } & Record<string, unknown>;
interface FieldDef { name: string; label: string; kind?: 'text' | 'long' | 'tags' | 'lines' | 'check' | 'date' | 'number' | 'url'; required?: boolean; hint?: string }
interface Section { key: 'education' | 'experience' | 'skills' | 'projects' | 'certifications'; title: string; one: string; fields: FieldDef[]; line: (i: Item) => string; detail?: (i: Item) => ReactNode }

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const dates = (i: Item) => [str(i.startDate), i.isCurrent ? 'present' : str(i.endDate)].filter(Boolean).join(' to ');
const bullets = (v: unknown) => Array.isArray(v) && v.length > 0 && <ul className="mt-1 list-disc pl-5">{(v as string[]).map((h) => <li key={h}>{h}</li>)}</ul>;
const DATE_HINT = 'YYYY or YYYY-MM';

const SECTIONS: Section[] = [
  {
    key: 'experience', title: 'Experience', one: 'experience', line: (i) => `${str(i.title)}, ${str(i.company)}`, detail: (i) => <>{[str(i.location), dates(i)].filter(Boolean).join(', ')}{bullets(i.highlights)}</>,
    fields: [
      { name: 'title', label: 'Job title', required: true }, { name: 'company', label: 'Company', required: true }, { name: 'location', label: 'Location' }, { name: 'startDate', label: 'Start', kind: 'date', hint: DATE_HINT }, { name: 'endDate', label: 'End', kind: 'date', hint: DATE_HINT },
      { name: 'isCurrent', label: 'I work here now', kind: 'check' }, { name: 'highlights', label: 'What you did', kind: 'lines', hint: 'One point per line' },
    ],
  },
  { key: 'skills', title: 'Skills', one: 'skill', line: (i) => str(i.name), detail: (i) => [str(i.category), i.years !== null ? `${Number(i.years)} years` : ''].filter(Boolean).join(', '), fields: [{ name: 'name', label: 'Skill', required: true }, { name: 'category', label: 'Group' }, { name: 'years', label: 'Years', kind: 'number' }] },
  {
    key: 'education', title: 'Education', one: 'education', line: (i) => [[str(i.degree), str(i.fieldOfStudy)].filter(Boolean).join(' in '), str(i.institution)].filter(Boolean).join(', '), detail: (i) => [dates(i), str(i.grade)].filter(Boolean).join(', '),
    fields: [{ name: 'institution', label: 'School or university', required: true }, { name: 'degree', label: 'Degree' }, { name: 'fieldOfStudy', label: 'Subject' }, { name: 'startDate', label: 'Start', kind: 'date', hint: DATE_HINT }, { name: 'endDate', label: 'End', kind: 'date', hint: DATE_HINT }, { name: 'grade', label: 'Grade' }, { name: 'description', label: 'Details', kind: 'long' }],
  },
  {
    key: 'projects', title: 'Projects', one: 'project', line: (i) => str(i.name), detail: (i) => <>{[str(i.description), ((i.technologies as string[] | undefined) ?? []).join(', ')].filter(Boolean).join(' ')}{bullets(i.highlights)}</>,
    fields: [{ name: 'name', label: 'Name', required: true }, { name: 'url', label: 'Link', kind: 'url' }, { name: 'description', label: 'What it is', kind: 'long' }, { name: 'technologies', label: 'Technologies', kind: 'tags' }, { name: 'highlights', label: 'Highlights', kind: 'lines', hint: 'One point per line' }],
  },
  {
    key: 'certifications', title: 'Certifications', one: 'certification', line: (i) => str(i.name), detail: (i) => [str(i.issuer), str(i.issuedOn)].filter(Boolean).join(', '),
    fields: [{ name: 'name', label: 'Name', required: true }, { name: 'issuer', label: 'Issued by' }, { name: 'issuedOn', label: 'Issued', kind: 'date', hint: DATE_HINT }, { name: 'expiresOn', label: 'Expires', kind: 'date', hint: DATE_HINT }, { name: 'credentialUrl', label: 'Link', kind: 'url' }],
  },
];

function SectionList({ section, items }: { section: Section; items: Item[] }) {
  const remove = useAction((id: string) => api.delete(`/profile/${section.key}/${id}`), { refresh: ['profile'], success: 'Removed' });
  return (
    <Panel title={section.title} action={<EntryDialog section={section} trigger={<Button size="sm"><Plus />Add {section.one}</Button>} />}>
      {items.length === 0 && <p className="text-muted-foreground">Nothing here yet. Add it by hand, or import it from a resume on the Resumes page.</p>}
      <ul className="divide-y">
        {items.map((i) => (
          <li key={i.id} className="flex items-start gap-2 py-3">
            <div className="min-w-0 flex-1"><p className="font-semibold">{section.line(i)}</p><div className="text-muted-foreground">{section.detail?.(i)}</div></div>
            <EntryDialog section={section} item={i} trigger={<Button variant="ghost" size="icon" aria-label={`Edit ${section.line(i)}`}><Pencil /></Button>} />
            <Confirm title={`Remove this ${section.one}?`} description={section.line(i)} action="Remove" onConfirm={() => remove.mutate(i.id)} trigger={<Button variant="ghost" size="icon" aria-label={`Remove ${section.line(i)}`}><Trash2 /></Button>} />
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function EntryDialog({ section, item, trigger }: { section: Section; item?: Item; trigger: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent title={item ? `Edit ${section.one}` : `Add ${section.one}`}><EntryForm section={section} item={item} onDone={() => setOpen(false)} /></DialogContent>
    </Dialog>
  );
}

function EntryForm({ section, item, onDone }: { section: Section; item?: Item; onDone: () => void }) {
  const defaults = Object.fromEntries(section.fields.map((f) => {
    const v = item?.[f.name];
    if (f.kind === 'check') return [f.name, Boolean(v)];
    if (f.kind === 'tags') return [f.name, v ?? []];
    if (f.kind === 'lines') return [f.name, ((v as string[] | undefined) ?? []).join('\n')];
    if (f.kind === 'number') return [f.name, v == null ? '' : String(Number(v))];
    return [f.name, v ?? ''];
  }));
  const { register, control, handleSubmit, formState: { errors } } = useForm<FieldValues>({ defaultValues: defaults });
  const save = useAction((values: FieldValues) => {
    const body = Object.fromEntries(section.fields.map((f) => [f.name, f.kind === 'lines' ? String(values[f.name]).split('\n').map((l) => l.trim()).filter(Boolean) : values[f.name]]));
    return item ? api.patch(`/profile/${section.key}/${item.id}`, body) : api.post(`/profile/${section.key}`, body);
  }, { refresh: ['profile', 'dashboard'], success: 'Saved', onDone });
  const rules = (f: FieldDef) => ({
    ...(f.required ? { required: 'This is required' } : {}),
    ...(f.kind === 'date' ? { pattern: { value: /^(\d{4}(-(0[1-9]|1[0-2])(-\d{2})?)?)?$/, message: `Use ${DATE_HINT}` } } : {}),
    ...(f.kind === 'number' ? { pattern: { value: /^\d*(\.\d)?$/, message: 'Enter a number' } } : {}),
    ...(f.kind === 'url' ? { pattern: { value: /^(https?:\/\/\S+)?$/, message: 'Start with https://' } } : {}),
  });
  return (
    <form className="space-y-4" onSubmit={(e) => void handleSubmit((v) => save.mutate(v))(e)} noValidate>
      {section.fields.map((f) => {
        if (f.kind === 'check') return <label key={f.name} className="flex min-h-8 items-center gap-2"><input type="checkbox" className="size-4 accent-primary" {...register(f.name)} />{f.label}</label>;
        const error = errors[f.name]?.message as string | undefined;
        return (
          <Field key={f.name} label={f.label} hint={f.hint} error={error}>
            {f.kind === 'tags'
              ? <Controller control={control} name={f.name} render={({ field }) => <TagInput value={field.value as string[]} onChange={field.onChange} />} />
              : f.kind === 'long' || f.kind === 'lines' ? <Textarea {...register(f.name, rules(f))} /> : <Input {...register(f.name, rules(f))} />}
          </Field>
        );
      })}
      <div className="flex justify-end"><Button type="submit" busy={save.isPending}>Save {section.one}</Button></div>
    </form>
  );
}
