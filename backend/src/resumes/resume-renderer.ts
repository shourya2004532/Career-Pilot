import { createRequire } from 'node:module';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import type { FullProfile } from '../profiles/profiles.service.js';

/** DejaVu covers the rupee sign and most scripts with Latin, Greek and Cyrillic letters. */
const fontDir = path.join(path.dirname(createRequire(import.meta.url).resolve('dejavu-fonts-ttf/package.json')), 'ttf');

export interface ResumeContent {
  profile: FullProfile;
  summary: string | null;
  skills: string[];
  experience: { item: FullProfile['experience'][number]; highlights: string[] }[];
  projects: { item: FullProfile['projects'][number]; highlights: string[] }[];
}

const INK = '#1c2430';
const MUTED = '#55606e';

/** One column, real text and standard headings, which applicant tracking systems read reliably. */
export function renderResume(content: ResumeContent): Promise<Buffer> {
  const { profile: p } = content;
  const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `${p.fullName ?? 'Resume'} - Resume`, Author: p.fullName ?? '' } });
  doc.registerFont('body', path.join(fontDir, 'DejaVuSans.ttf'));
  doc.registerFont('bold', path.join(fontDir, 'DejaVuSans-Bold.ttf'));
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const heading = (title: string) => {
    if (doc.y > doc.page.height - 110) doc.addPage();
    doc.moveDown(0.8).font('bold').fontSize(11).fillColor(INK).text(title);
    doc.moveTo(50, doc.y + 2).lineTo(doc.page.width - 50, doc.y + 2).lineWidth(0.5).strokeColor('#b8c0ca').stroke();
    doc.moveDown(0.5);
  };
  const entry = (title: string, when: string, bullets: string[], detail?: string | null) => {
    if (doc.y > doc.page.height - 90) doc.addPage();
    doc.font('bold').fontSize(9.5).fillColor(INK).text(title, { continued: Boolean(when) });
    if (when) doc.font('body').fillColor(MUTED).text(`   ${when}`);
    doc.font('body').fontSize(9).fillColor(INK);
    if (detail) doc.text(detail, { lineGap: 1.5 });
    for (const b of bullets) doc.text(`•  ${b}`, { indent: 8, lineGap: 1.5 });
    doc.moveDown(0.5);
  };
  const dates = (a: string | null, b: string | null, current = false) => [a, current ? 'present' : b].filter(Boolean).join(' – ');

  doc.font('bold').fontSize(18).fillColor(INK).text(p.fullName ?? '');
  if (p.headline) doc.font('body').fontSize(10.5).fillColor(MUTED).text(p.headline);
  const contact = [p.email, p.phone, p.location, p.linkedinUrl, p.githubUrl, p.portfolioUrl].filter(Boolean).join('  |  ');
  if (contact) doc.moveDown(0.2).font('body').fontSize(8.5).fillColor(MUTED).text(contact);

  if (content.summary) {
    heading('Summary');
    doc.font('body').fontSize(9).fillColor(INK).text(content.summary, { lineGap: 1.5 });
  }
  if (content.skills.length) {
    heading('Skills');
    doc.font('body').fontSize(9).fillColor(INK).text(content.skills.join(', '), { lineGap: 1.5 });
  }
  if (content.experience.length) {
    heading('Experience');
    for (const { item: e, highlights } of content.experience) {
      entry([e.title, e.company, e.location].filter(Boolean).join(', '), dates(e.startDate, e.endDate, e.isCurrent), highlights);
    }
  }
  if (content.projects.length) {
    heading('Projects');
    for (const { item: x, highlights } of content.projects) {
      entry(x.name, x.technologies.join(', '), highlights, [x.description, x.url].filter(Boolean).join(' '));
    }
  }
  if (p.education.length) {
    heading('Education');
    for (const e of p.education) {
      entry([[e.degree, e.fieldOfStudy].filter(Boolean).join(' in '), e.institution].filter(Boolean).join(', '), dates(e.startDate, e.endDate), [], e.grade);
    }
  }
  if (p.certifications.length) {
    heading('Certifications');
    for (const c of p.certifications) entry([c.name, c.issuer].filter(Boolean).join(', '), c.issuedOn ?? '', []);
  }
  if (p.achievements.length) {
    heading('Achievements');
    doc.font('body').fontSize(9).fillColor(INK);
    for (const a of p.achievements) doc.text(`•  ${a}`, { indent: 8, lineGap: 1.5 });
  }
  doc.end();
  return done;
}
