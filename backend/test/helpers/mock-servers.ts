import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface MockServer { url: string; close(): Promise<void> }

async function listen(handler: (req: IncomingMessage, res: ServerResponse, body: string) => unknown): Promise<{ server: Server } & MockServer> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => void Promise.resolve(handler(req, res, Buffer.concat(chunks).toString('latin1'))));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}

const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};

// ------------------------------------------------------------ AI

export interface AiCall { path: string; system: string; user: string; body: Record<string, unknown> }
export type AiReply = { json?: unknown; text?: string; status?: number; error?: string; delayMs?: number; headers?: Record<string, string>; usage?: { in: number; out: number } | null; finish?: string };

export interface MockAi extends MockServer { calls: AiCall[]; respond(fn: (call: AiCall) => AiReply): void }

export const MODEL = 'test/chat-model';
export const RESPONSES_MODEL = 'test/codex-model';

/** Speaks the AICredits format: GET /models with INR prices, /chat/completions and /responses. */
export async function startMockAi(): Promise<MockAi> {
  const calls: AiCall[] = [];
  let respond: (call: AiCall) => AiReply = () => ({ json: {} });
  const base = await listen(async (req, res, raw) => {
    if (req.url?.endsWith('/models')) {
      const common = { object: 'model', is_active: true, input_cost_per_token_inr: 0.00001, output_cost_per_token_inr: 0.00005, context_length: 128000 };
      return json(res, 200, { data: [
        { id: MODEL, name: 'Chat', endpoints: ['/v1/chat/completions', '/v1/responses'], ...common },
        { id: RESPONSES_MODEL, name: 'Codex', endpoints: ['/v1/responses'], ...common },
        { id: 'test/off', endpoints: ['/v1/chat/completions'], ...common, is_active: false },
        { id: 'test/embed', endpoints: ['/v1/embeddings'], ...common },
        { broken: true },
      ] });
    }
    const body = JSON.parse(Buffer.from(raw, 'latin1').toString('utf8')) as Record<string, unknown>;
    const messages = (body.messages ?? []) as { content: string }[];
    const call: AiCall = { path: req.url ?? '', system: (body.instructions as string | undefined) ?? messages[0]?.content ?? '', user: (body.input as string | undefined) ?? messages[1]?.content ?? '', body };
    calls.push(call);
    const r = respond(call);
    if (r.delayMs) await new Promise((d) => setTimeout(d, r.delayMs));
    if (r.status && r.status >= 400) return json(res, r.status, { error: { message: r.error ?? 'failed', type: 'x', code: r.status } }, r.headers);
    const text = r.text ?? JSON.stringify(r.json);
    const usage = r.usage === undefined ? { in: 500, out: 100 } : r.usage;
    if (call.path.endsWith('/responses')) {
      return json(res, 200, {
        id: 'r', object: 'response', status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] }],
        usage: usage && { input_tokens: usage.in, output_tokens: usage.out, total_tokens: usage.in + usage.out },
      });
    }
    return json(res, 200, {
      id: 'c', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: r.finish ?? 'stop' }],
      usage: usage && { prompt_tokens: usage.in, completion_tokens: usage.out, total_tokens: usage.in + usage.out },
    });
  });
  return { url: `${base.url}/v1`, close: base.close, calls, respond: (fn) => { respond = fn; } };
}

// ------------------------------------------------------------ Google

export interface MockMail { id: string; threadId?: string; from: string; subject: string; text: string; date?: Date; auth?: boolean; ics?: string; labels?: string[] }
export interface MockGoogle extends MockServer {
  deliver(m: MockMail): void;
  state: { historyId: number; refreshWorks: boolean; historyExpired: boolean; scope: string; revoked: string[]; fullReads: string[]; tokenRequests: URLSearchParams[] };
}

export async function startMockGoogle(): Promise<MockGoogle> {
  const mail: (MockMail & { history: number })[] = [];
  const state: MockGoogle['state'] = {
    historyId: 100, refreshWorks: true, historyExpired: false, scope: 'https://www.googleapis.com/auth/gmail.readonly', revoked: [], fullReads: [], tokenRequests: [],
  };
  const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
  const base = await listen((req, res, body) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/token') {
      const p = new URLSearchParams(body);
      state.tokenRequests.push(p);
      if (p.get('grant_type') === 'refresh_token' && !state.refreshWorks) return json(res, 400, { error: 'invalid_grant' });
      if (p.get('grant_type') === 'authorization_code' && p.get('code') !== 'good-code') return json(res, 400, { error: 'invalid_request' });
      return json(res, 200, { access_token: `access-${state.tokenRequests.length}`, expires_in: 3600, scope: state.scope, ...(p.get('grant_type') === 'authorization_code' ? { refresh_token: 'refresh-secret' } : {}) });
    }
    if (url.pathname === '/revoke') { state.revoked.push(new URLSearchParams(body).get('token') ?? ''); return json(res, 200, {}); }
    if (!req.headers.authorization?.startsWith('Bearer access-')) return json(res, 401, {});
    const path = url.pathname.replace('/gmail/v1/users/me', '');
    if (path === '/profile') return json(res, 200, { emailAddress: 'Me@Example.com', historyId: String(state.historyId) });
    if (path === '/messages') return json(res, 200, { messages: mail.map((m) => ({ id: m.id })) });
    if (path === '/history') {
      if (state.historyExpired) return json(res, 404, {});
      const start = Number(url.searchParams.get('startHistoryId'));
      return json(res, 200, { historyId: String(state.historyId), history: mail.filter((m) => m.history > start).map((m) => ({ messagesAdded: [{ message: { id: m.id, labelIds: m.labels ?? ['INBOX'] } }] })) });
    }
    const m = mail.find((x) => path === `/messages/${x.id}`);
    if (!m) return json(res, 404, {});
    const full = url.searchParams.get('format') === 'full';
    if (full) state.fullReads.push(m.id);
    return json(res, 200, {
      id: m.id, threadId: m.threadId ?? `t-${m.id}`, snippet: m.text.slice(0, 120), internalDate: String((m.date ?? new Date()).getTime()),
      payload: {
        mimeType: 'multipart/alternative',
        headers: [
          { name: 'Subject', value: m.subject }, { name: 'From', value: m.from },
          { name: 'Authentication-Results', value: m.auth === false ? 'mx.google.com; dkim=fail; dmarc=fail' : 'mx.google.com; dkim=pass header.i=@x; dmarc=pass' },
        ],
        ...(full ? { parts: [{ mimeType: 'text/plain', body: { data: b64(m.text) } }, ...(m.ics ? [{ mimeType: 'text/calendar', body: { data: b64(m.ics) } }] : [])] } : {}),
      },
    });
  });
  return { url: base.url, close: base.close, state, deliver: (m) => { state.historyId += 10; mail.push({ ...m, history: state.historyId }); } };
}

// ------------------------------------------------------------ job portal

export interface MockPortal extends MockServer { submissions: string[]; setVariant(v: PortalVariant): void }
export type PortalVariant = 'normal' | 'changed' | 'silent' | 'captcha' | 'login' | 'steps' | 'rejecting' | 'crash';

const page = (body: string) => `<!doctype html><html><head><title>Acme careers</title></head><body>${body}</body></html>`;

/** A stand-in for an employer's site. Tests never touch a real one. */
export async function startMockPortal(): Promise<MockPortal> {
  const submissions: string[] = [];
  let variant: PortalVariant = 'normal';
  const form = () => page(`
    <h1>Backend Engineer</h1>
    ${variant === 'captcha' ? '<div class="g-recaptcha" data-sitekey="x"></div>' : ''}
    ${variant === 'login' ? '<input type="password" name="pw">' : ''}
    <form method="post" action="/submit" enctype="multipart/form-data" ${variant === 'rejecting' ? 'onsubmit="event.preventDefault();document.getElementById(\'e\').innerText=\'Please try later\'"' : ''} ${variant === 'silent' ? 'onsubmit="event.preventDefault();fetch(\'/submit\',{method:\'POST\',body:new FormData(this)})"' : ''}>
      <p id="e" role="alert"></p>
      <p><label for="fn">First name *</label><input id="fn" name="first_name" required></p>
      <p><label for="ln">Last name *</label><input id="ln" name="last_name" required></p>
      <p><label for="em">Email *</label><input id="em" name="email" type="email" required></p>
      <p><label for="ph">Phone</label><input id="ph" name="phone" type="tel"></p>
      <p><label for="cv">Resume/CV *</label><input id="cv" name="resume" type="file" required></p>
      <p><label for="why">Why do you want to work here? *</label><textarea id="why" name="why" required></textarea></p>
      <p><label for="sal">What is your expected salary? *</label><input id="sal" name="salary" required></p>
      <fieldset><legend>Are you legally authorized to work in India? *</legend>
        <label><input type="radio" name="auth" value="1" required> Yes</label><label><input type="radio" name="auth" value="0"> No</label></fieldset>
      <p><label for="src">How did you hear about us?</label><select id="src" name="source"><option value="">Select</option><option value="a">Job board</option><option value="b">Friend</option></select></p>
      ${variant === 'changed' ? '<p><label for="visa">Do you need visa sponsorship? *</label><input id="visa" name="visa" required></p>' : ''}
      <input type="hidden" name="token" value="t">
      <button type="submit">${variant === 'steps' ? 'Next' : 'Submit application'}</button>
    </form>`);
  const posting = (title: string, id: number) => `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org', '@type': 'JobPosting', title, url: `/jobs/${id}`, identifier: { value: String(id) }, hiringOrganization: { name: 'Acme' }, employmentType: 'FULL_TIME',
    jobLocation: { address: { addressLocality: 'Bengaluru', addressCountry: 'IN' } }, description: '<p>We need <b>Node.js</b>, PostgreSQL and Docker. 2-4 years of experience.</p>',
    baseSalary: { currency: 'INR', value: { unitText: 'YEAR', minValue: 1500000, maxValue: 2400000 } },
  })}</script>`;
  const base = await listen((req, res, body) => {
    const html = (status: number, content: string) => { res.writeHead(status, { 'content-type': 'text/html' }); res.end(content); };
    switch (req.url?.split('?')[0]) {
      case '/robots.txt': res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('User-agent: *\nDisallow: /private/\n');
      case '/apply': return html(200, form());
      case '/submit':
        if (variant === 'crash') { submissions.push(body); req.socket.destroy(); return undefined; }
        submissions.push(body);
        return html(200, page(variant === 'silent' ? 'ok' : '<h1>Thank you for applying!</h1><p>We have received your application.</p>'));
      case '/careers': return html(200, page(`<a href="/jobs/1">Backend</a> ${posting('Backend Engineer', 1)} ${posting('Accountant', 2)}`));
      case '/private/careers': return html(200, page(posting('Secret Engineer', 3)));
      case '/redirect': res.writeHead(302, { location: 'http://localhost:1/private' }); return res.end();
      case '/feed.xml':
        res.writeHead(200, { 'content-type': 'application/rss+xml' });
        return res.end(`<?xml version="1.0"?><rss><channel><title>Jobs</title>
          <item><title>Globex: Senior Node.js Developer</title><link>${base.url}/apply?utm_source=feed</link><guid>g1</guid><region>Anywhere</region><description>&lt;p&gt;Remote role. 3+ years of experience with Node.js, TypeScript and AWS.&lt;/p&gt;&lt;script&gt;alert(1)&lt;/script&gt;</description><pubDate>Mon, 14 Dec 2026 10:00:00 GMT</pubDate></item>
          <item><title>Initech: Chef</title><link>${base.url}/chef</link><guid>g2</guid><description>Cook</description></item></channel></rss>`);
      default: return html(404, page('Not found'));
    }
  });
  return { url: base.url, close: base.close, submissions, setVariant: (v) => { variant = v; } };
}
