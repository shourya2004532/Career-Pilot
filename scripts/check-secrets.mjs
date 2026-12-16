import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Looks for credentials in every file that Git tracks or would add. Run it before a push.
const PATTERNS = [
  ['AI key', /\bsk-[A-Za-z0-9_-]{20,}/], ['Google secret', /\bGOCSPX-[A-Za-z0-9_-]{10,}/], ['Google token', /\b(ya29\.|1\/\/0)[A-Za-z0-9_-]{20,}/], ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/], ['database password', /postgres(ql)?:\/\/[^:\s/]+:(?!careerpilot@|PASSWORD@|p@|password@)[^@\s]+@/],
];
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const found = [];
for (const file of files) {
  if (/(^|\/)\.env($|\.(?!.*example))/.test(file)) found.push(`${file}: environment file`);
  if (/package-lock\.json$|\.(png|pdf|woff2?)$/.test(file)) continue;
  const text = readFileSync(file, 'utf8');
  for (const [name, re] of PATTERNS) if (re.test(text)) found.push(`${file}: ${name}`);
}
if (found.length) {
  console.error(`Possible secrets:\n${found.map((f) => `  ${f}`).join('\n')}`);
  process.exit(1);
}
console.log(`No secrets found in ${files.length} files.`);
