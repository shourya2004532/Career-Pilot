import { readFileSync } from 'node:fs';

// On Vercel, /api is forwarded by vercel.json, which cannot read environment variables.
// This stops a deployment that still has the placeholder address in it.
if (process.env.VERCEL && !process.env.VITE_API_BASE_URL) {
  const config = readFileSync(new URL('../vercel.json', import.meta.url), 'utf8');
  if (config.includes('YOUR-BACKEND')) {
    console.error('frontend/vercel.json still contains YOUR-BACKEND. Replace it with your Render service name. See DEPLOYMENT.md, step 11.');
    process.exit(1);
  }
}
for (const name of Object.keys(process.env)) {
  if (name.startsWith('VITE_') && /SECRET|KEY|TOKEN|PASSWORD|DATABASE/i.test(name)) {
    console.error(`${name} would be readable by anyone who opens the site. Remove it from the frontend's environment.`);
    process.exit(1);
  }
}
