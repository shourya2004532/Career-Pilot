import { Download, Eye, Star, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { api } from '@/api/client';
import { useAction, useGet } from '@/api/hooks';
import type { Resume, ResumeVersion, ResumeVersionDetails } from '@/api/types';
import { Confirm } from '@/components/confirm';
import { PageHeader } from '@/components/layout';
import { Empty, Loading, Note, Query } from '@/components/states';
import { Strip } from '@/components/strip';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { download, useBlobUrl } from '@/lib/use-blob-url';
import { formatDate } from '@/lib/utils';

const MAX_MB = 5;

export function ResumesPage() {
  const query = useGet<Resume[]>('/resumes', { refetchInterval: (d) => (d?.some((r) => r.versions.some((v) => v.parseStatus === 'PENDING')) ? 2000 : false) });
  return (
    <>
      <PageHeader title="Resumes" intro="Your own files stay exactly as you uploaded them. Tailored versions are kept apart."><UploadButton label="Upload resume" /></PageHeader>
      <Query query={query}>
        {(all) => {
          const [own, made] = [all.filter((r) => r.kind === 'ORIGINAL'), all.filter((r) => r.kind === 'GENERATED')];
          return (
            <div className="space-y-8">
              <section>
                <h2 className="mb-2">Your resumes</h2>
                {own.length ? <ul className="space-y-3">{own.map((r) => <ResumeItem key={r.id} resume={r} />)}</ul> : <Empty title="No resume yet" action={<UploadButton label="Upload resume" />}>Upload a PDF or DOCX file. CareerPilot reads it, and you decide what goes into your profile.</Empty>}
              </section>
              <section>
                <h2 className="mb-2">Tailored resumes</h2>
                {made.length ? <ul className="space-y-3">{made.map((r) => <ResumeItem key={r.id} resume={r} />)}</ul> : <p className="text-muted-foreground">Open a job and choose "Tailor resume" to make one.</p>}
              </section>
            </div>
          );
        }}
      </Query>
    </>
  );
}

function UploadButton({ resumeId, label, small }: { resumeId?: string; label: string; small?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const upload = useAction((file: File) => {
    const body = new FormData();
    if (resumeId) body.append('resumeId', resumeId);
    body.append('file', file);
    return api.post('/resumes', body);
  }, { refresh: ['resumes', 'dashboard'], success: 'Uploaded. Reading the file now.' });
  return (
    <div>
      <input ref={input} type="file" className="sr-only" tabIndex={-1} aria-label={label} accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          const problem = !/\.(pdf|docx)$/i.test(file.name) ? 'Choose a PDF or DOCX file.' : file.size > MAX_MB * 1_000_000 ? `The file is larger than ${MAX_MB} MB.` : null;
          setError(problem);
          if (!problem) upload.mutate(file);
        }} />
      <Button variant={small ? 'outline' : 'default'} size={small ? 'sm' : 'default'} busy={upload.isPending} onClick={() => input.current?.click()}><Upload />{label}</Button>
      {error && <p role="alert" className="mt-1 text-sm text-destructive">{error}</p>}
    </div>
  );
}

function ResumeItem({ resume: r }: { resume: Resume }) {
  const makeDefault = useAction(() => api.patch(`/resumes/${r.id}`, { isDefault: true }), { refresh: ['resumes'], success: `${r.name} is now your default` });
  const remove = useAction(() => api.delete(`/resumes/${r.id}`), { refresh: ['resumes', 'dashboard'], success: 'Deleted' });
  return (
    <li>
      <Strip holder={r.kind === 'ORIGINAL' ? '#172a45' : '#7a4fa3'} className="block">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h3 className="flex flex-wrap items-center gap-2">{r.name}{r.isDefault && <Badge tone="info">Default</Badge>}</h3>
          <div className="flex flex-wrap gap-1">
            {r.kind === 'ORIGINAL' && !r.isDefault && <Button variant="ghost" size="sm" onClick={() => makeDefault.mutate(undefined)}><Star />Make default</Button>}
            {r.kind === 'ORIGINAL' && <UploadButton resumeId={r.id} label="Upload new version" small />}
            <Confirm title={`Delete ${r.name}?`} description="All its versions and files are deleted. This cannot be undone." action="Delete resume" onConfirm={() => remove.mutate(undefined)} trigger={<Button variant="ghost" size="sm" aria-label={`Delete ${r.name}`}><Trash2 /></Button>} />
          </div>
        </div>
        <ul className="border-t">{r.versions.map((v) => <VersionRow key={v.id} v={v} />)}</ul>
      </Strip>
    </li>
  );
}

function VersionRow({ v }: { v: ResumeVersion }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2 last:border-0">
      <span className="figure font-semibold">v{v.version}</span>
      <span className="min-w-0 flex-1 basis-40 truncate">{v.fileName}</span>
      {v.parseStatus === 'PENDING' && <Badge tone="info">Reading</Badge>}
      {v.parseStatus === 'FAILED' && <Badge tone="bad">Could not be read</Badge>}
      <span className="text-sm text-muted-foreground">{formatDate(v.createdAt)}</span>
      <Dialog>
        <DialogTrigger asChild><Button variant="ghost" size="sm"><Eye />Open</Button></DialogTrigger>
        <DialogContent title={`${v.fileName}, version ${v.version}`} wide><VersionView id={v.id} /></DialogContent>
      </Dialog>
      <Button variant="ghost" size="sm" aria-label={`Download ${v.fileName}`} onClick={() => void download(`/resumes/versions/${v.id}/file?download=true`, v.fileName)}><Download /></Button>
    </li>
  );
}

function VersionView({ id }: { id: string }) {
  const query = useGet<ResumeVersionDetails>(`/resumes/versions/${id}`, { refetchInterval: (d) => (d?.parseStatus === 'PENDING' ? 2000 : false) });
  return (
    <Query query={query}>
      {(v) => (
        <Tabs defaultValue="preview">
          <TabsList aria-label="Resume details"><TabsTrigger value="preview">Preview</TabsTrigger>{v.resume.kind === 'ORIGINAL' ? <TabsTrigger value="parsed">What was read</TabsTrigger> : <TabsTrigger value="how">How it was made</TabsTrigger>}</TabsList>
          <TabsContent value="preview"><Preview v={v} /></TabsContent>
          <TabsContent value="parsed"><Parsed v={v} /></TabsContent>
          <TabsContent value="how" className="space-y-3">
            <p>{v.provenance?.method === 'ai' ? 'AI chose which of your facts to show and in which order. The bullet points are your own words.' : 'CareerPilot put your facts in order by rules, without AI.'}</p>
            {Boolean(v.provenance?.rejectedClaims.length) && <Note tone="warn" title="Left out">The AI suggested these, but your profile does not support them: {v.provenance!.rejectedClaims.join(', ')}.</Note>}
          </TabsContent>
        </Tabs>
      )}
    </Query>
  );
}

function Preview({ v }: { v: ResumeVersionDetails }) {
  const pdf = v.mimeType === 'application/pdf';
  const { url, isError } = useBlobUrl(pdf ? `/resumes/versions/${v.id}/file` : null);
  if (!pdf) return <div><p className="mb-2 text-muted-foreground">Word files are shown as text. Download the file to see its layout.</p><pre className="max-h-[60dvh] overflow-auto rounded-md border p-4 font-sans whitespace-pre-wrap">{v.extractedText ?? 'The text is not ready yet.'}</pre></div>;
  if (isError) return <Note tone="bad">The file could not be loaded.</Note>;
  return url ? <iframe title={`Preview of ${v.fileName}`} src={url} className="h-[65dvh] w-full rounded-md border" /> : <Loading />;
}

function Parsed({ v }: { v: ResumeVersionDetails }) {
  const again = useAction(() => api.post(`/resumes/versions/${v.id}/analyze`), { refresh: ['resumes'], success: 'Reading the file again' });
  const use = useAction(() => api.post<{ added: Record<string, number> }>(`/resumes/versions/${v.id}/import`), {
    refresh: ['profile', 'dashboard'],
    success: (r) => { const added = Object.entries(r.added).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`); return added.length ? `Added to your profile: ${added.join(', ')}` : 'Your profile already had all of this'; },
  });
  if (v.parseStatus === 'PENDING') return <Loading />;
  const p = v.parsedData;
  if (v.parseStatus === 'FAILED' || !p) return <Note tone="bad" title="The file could not be read" action={<Button variant="outline" size="sm" busy={again.isPending} onClick={() => again.mutate(undefined)}>Try again</Button>}>{v.parseError}</Note>;
  const when = (x: { startDate: string | null; endDate: string | null; isCurrent?: boolean }) => [x.startDate, x.isCurrent ? 'present' : x.endDate].filter(Boolean).join(' to ');
  return (
    <div className="space-y-4">
      <Note title="Check this before you use it" action={<Button size="sm" busy={use.isPending} onClick={() => use.mutate(undefined)}>Add to profile</Button>}>Adding fills empty fields and adds new entries. It never replaces what is in your profile.</Note>
      <p>{Object.values(p.contact).filter(Boolean).join(', ')}</p>
      {p.summary && <p>{p.summary}</p>}
      <div><h3>Skills</h3><p>{p.skills.join(', ') || 'None found'}</p></div>
      <div><h3>Experience</h3>{p.experience.length ? p.experience.map((x, i) => <div key={i} className="mt-1"><p className="font-medium">{x.title}, {x.company} <span className="font-normal text-muted-foreground">{when(x)}</span></p><ul className="list-disc pl-5">{x.highlights.map((h) => <li key={h}>{h}</li>)}</ul></div>) : <p>None found</p>}</div>
      <div><h3>Education</h3>{p.education.length ? p.education.map((x, i) => <p key={i}>{[x.degree, x.fieldOfStudy, x.institution].filter(Boolean).join(', ')} <span className="text-muted-foreground">{when(x)}</span></p>) : <p>None found</p>}</div>
      {p.projects.length > 0 && <div><h3>Projects</h3>{p.projects.map((x, i) => <p key={i}>{x.name}</p>)}</div>}
      {p.certifications.length > 0 && <div><h3>Certifications</h3>{p.certifications.map((x, i) => <p key={i}>{x.name}</p>)}</div>}
      <p className="text-sm text-muted-foreground">Read by {v.parsedBy}. <button type="button" className="underline underline-offset-3" onClick={() => again.mutate(undefined)}>Read again</button></p>
    </div>
  );
}
