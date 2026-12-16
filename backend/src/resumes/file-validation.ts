import { DomainError } from '../common/errors.js';

export interface ValidFile {
  extension: 'pdf' | 'docx';
  mimeType: string;
}

const MAX_UNPACKED = 60_000_000;
const MAX_ENTRIES = 2_000;
const invalid = (message: string) => new DomainError('INVALID_FILE', message);

/** Decides the type from the bytes. The file name and the browser's content type are not trusted. */
export function validateResumeFile(data: Buffer, maxBytes: number): ValidFile {
  if (!data.length) throw invalid('The file is empty.');
  if (data.length > maxBytes) throw new DomainError('TOO_LARGE', `The file is larger than ${Math.round(maxBytes / 1_000_000)} MB.`, 413);
  if (data.subarray(0, 1024).includes('%PDF-')) {
    validatePdf(data);
    return { extension: 'pdf', mimeType: 'application/pdf' };
  }
  if (data.readUInt32BE(0) === 0x504b0304) {
    validateDocx(data);
    return { extension: 'docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
  }
  throw invalid('Upload a PDF or DOCX file.');
}

function validatePdf(data: Buffer): void {
  const body = data.toString('latin1');
  if (!body.includes('%%EOF')) throw invalid('The PDF is incomplete.');
  // Names can hide characters as #xx, so they are decoded first. Compressed object streams are not
  // inspected here; the parser runs no scripts, and the preview is the browser's sandboxed viewer.
  const names = body.replace(/#([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  if (/\/(JavaScript|JS|Launch|EmbeddedFile|RichMedia|XFA)\b/.test(names)) throw invalid('PDFs with scripts, forms or attached files are not accepted.');
  if (/\/Encrypt\b/.test(names)) throw invalid('Remove the password from the PDF first.');
}

/** Reads the ZIP directory without unpacking anything, to refuse macros and decompression bombs. */
function validateDocx(data: Buffer): void {
  const broken = () => invalid('The DOCX file is damaged.');
  const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > data.length) throw broken();
  const count = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16);
  if (count === 0xffff || count > MAX_ENTRIES) throw invalid('The DOCX file has too many parts.');
  const names = new Set<string>();
  let unpacked = 0;
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > data.length || data.readUInt32LE(at) !== 0x02014b50) throw broken();
    if (data.readUInt16LE(at + 8) & 1) throw invalid('Remove the password from the DOCX first.');
    unpacked += data.readUInt32LE(at + 24);
    const nameLength = data.readUInt16LE(at + 28);
    const name = data.toString('utf8', at + 46, at + 46 + nameLength);
    if (name.includes('..') || name.startsWith('/')) throw broken();
    if (/vbaProject|\.(exe|dll|js|vbs|bat|cmd|ps1|scr)$|embeddings\//i.test(name)) throw invalid('DOCX files with macros or embedded objects are not accepted.');
    names.add(name);
    at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
  }
  if (unpacked > MAX_UNPACKED || unpacked > data.length * 200) throw invalid('The DOCX file unpacks to an unreasonable size.');
  if (!names.has('[Content_Types].xml') || !names.has('word/document.xml')) throw invalid('That ZIP file is not a DOCX document.');
}
