import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';

export const RESUME_LINES = [
  'Asha Rao', 'Backend Engineer', 'asha.rao@example.com | +91 98765 43210 | linkedin.com/in/asharao | github.com/asharao', '', 'SUMMARY', 'Backend engineer with a focus on reliable APIs.', '',
  'TECHNICAL SKILLS', 'Languages: JavaScript, TypeScript, Python', 'Databases: PostgreSQL, Redis', '', 'WORK EXPERIENCE', 'Backend Engineer | Initrode    Jun 2023 - Present', '• Built a billing API in Node.js used by 40 teams',
  '• Cut PostgreSQL query time by 30%', 'Intern | Globex    Jan 2023 - May 2023', '• Wrote integration tests', '', 'EDUCATION', 'B.E. Computer Science, RV College of Engineering    2019 - 2023', 'CGPA: 8.7/10', '',
  'CERTIFICATIONS', 'AWS Certified Cloud Practitioner',
];

export function makePdf(lines: string[] = RESUME_LINES): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.fontSize(10);
    for (const l of lines) doc.text(l || ' ');
    doc.end();
  });
}

interface Zip { file(name: string, data: string): Zip; generateAsync(o: { type: 'nodebuffer' }): Promise<Buffer> }
// Mammoth's own ZIP library, so the tests need no extra package.
const JSZip = createRequire(createRequire(import.meta.url).resolve('mammoth'))('jszip') as new () => Zip;

export function makeDocx(lines: string[] = RESUME_LINES, extra: Record<string, string> = {}): Promise<Buffer> {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const zip = new JSZip()
    .file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    .file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    .file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${lines.map((l) => `<w:p><w:r><w:t xml:space="preserve">${esc(l)}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`);
  for (const [name, data] of Object.entries(extra)) zip.file(name, data);
  return zip.generateAsync({ type: 'nodebuffer' });
}
