import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';

const MAX_PAGES = 30;
const MAX_CHARS = 60_000;

/** Returns the text with line breaks kept, because line structure is what the parsers use. */
export async function extractResumeText(data: Buffer, mimeType: string): Promise<string> {
  const raw = mimeType === 'application/pdf' ? await pdfText(data) : (await mammoth.extractRawText({ buffer: data })).value;
  const text = raw
    .normalize('NFKC')
    .replace(/\r/g, '')
    .replace(/[\p{Cc}\p{Cf}\p{Co}]/gu, (c) => (c === '\n' ? c : c === '\t' ? ' ' : ''))
    .replace(/[ \u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_CHARS);
  if (text.replace(/\s/g, '').length < 50) {
    throw new Error('No text could be read. The file may be a scan. Upload a version with selectable text.');
  }
  return text;
}

async function pdfText(data: Buffer): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(data));
  try {
    if (pdf.numPages > MAX_PAGES) throw new Error(`The PDF has ${pdf.numPages} pages. The limit is ${MAX_PAGES}.`);
    const { text } = await extractText(pdf, { mergePages: false });
    return text.join('\n');
  } finally {
    await pdf.loadingTask.destroy();
  }
}
