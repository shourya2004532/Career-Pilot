import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { z } from 'zod';
import { AiError } from '../../src/ai/ai-provider.interface.js';
import { AiService } from '../../src/ai/ai.service.js';
import { login, startApp, type TestApp } from '../helpers/app.js';
import { type MockAi, MODEL, RESPONSES_MODEL, startMockAi } from '../helpers/mock-servers.js';

let t: TestApp;
let ai: MockAi;
let userId: string;
const schema = z.object({ n: z.number() });
const ask = (key: unknown, over: object = {}) => t.app.get(AiService).generate({ userId, type: 'test', instructions: 'i', input: 'x', cacheKey: key, schema, ...over });
const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof AiError ? e.code : String(e)));

beforeAll(async () => {
  ai = await startMockAi();
  t = await startApp({ AICREDITS_API_KEY: 'sk-test', AICREDITS_BASE_URL: ai.url, AICREDITS_MODEL: MODEL, AI_TIMEOUT_SECONDS: '5' });
  await login(t);
  userId = await t.userId();
});
afterAll(async () => { await t.close(); await ai.close(); });
beforeEach(async () => {
  ai.calls.length = 0;
  ai.respond(() => ({ json: { n: 1 } }));
  await t.prisma.aIUsageRecord.deleteMany();
  await t.prisma.userBudget.updateMany({ data: { monthlyLimit: 200 } });
});

it('reads the price from the catalogue and records tokens and cost', async () => {
  expect(await ask('a')).toEqual({ n: 1 });
  const price = await t.prisma.aIModelPricing.findUniqueOrThrow({ where: { model: MODEL } });
  expect(Number(price.inputPerMillion)).toBeCloseTo(10);
  const r = await t.prisma.aIUsageRecord.findFirstOrThrow();
  expect(r).toMatchObject({ status: 'SUCCESS', inputTokens: 500, outputTokens: 100, model: MODEL, requestType: 'test', endpoint: 'chat' });
  expect(Number(r.estimatedCost)).toBeCloseTo(((500 * 10 + 100 * 50) / 1e6) * 1.1, 5);
  expect(ai.calls[0].body).toMatchObject({ max_tokens: 800, response_format: { type: 'json_object' } });
});
it('answers repeated and simultaneous requests once', async () => {
  await Promise.all([ask('b'), ask('b'), ask('b')]);
  await ask('b');
  expect(ai.calls).toHaveLength(1);
  expect(await t.prisma.aIUsageRecord.count({ where: { status: 'CACHED' } })).toBe(1);
});
it('retries malformed replies a limited number of times and counts each one', async () => {
  let n = 0;
  ai.respond(() => (++n === 1 ? { text: 'not json' } : { json: { n: 2 } }));
  expect(await ask('c')).toEqual({ n: 2 });
  expect(ai.calls[1].user).toContain('last reply was rejected');
  ai.calls.length = 0;
  ai.respond(() => ({ text: 'never json' }));
  expect(await code(ask('d'))).toBe('INVALID_RESPONSE');
  expect(ai.calls).toHaveLength(3);
  expect(await t.prisma.aIUsageRecord.count({ where: { status: 'FAILED', estimatedCost: { gt: 0 } } })).toBe(4);
});
it('waits when rate limited and does not retry when that cannot help', async () => {
  let n = 0;
  ai.respond(() => (++n === 1 ? { status: 429, headers: { 'retry-after': '0.01' } } : { json: { n: 3 } }));
  expect(await ask('e')).toEqual({ n: 3 });
  for (const [status, want] of [[401, 'AUTHENTICATION'], [402, 'INSUFFICIENT_FUNDS'], [400, 'BAD_REQUEST']] as const) {
    ai.calls.length = 0;
    ai.respond(() => ({ status, error: 'echo of the prompt' }));
    expect(await code(ask(`f${status}`))).toBe(want);
    expect(ai.calls).toHaveLength(1);
  }
  const failed = await t.prisma.aIUsageRecord.findMany({ where: { status: 'FAILED' } });
  for (const r of failed) {
    expect(Number(r.estimatedCost)).toBe(0);
    expect(r.errorMessage).not.toContain('echo');
  }
});
it('adapts to a model that names its parameters differently', async () => {
  ai.respond((c) => ('max_tokens' in c.body ? { status: 400, error: "Use 'max_completion_tokens' instead" } : 'response_format' in c.body ? { status: 400, error: 'response_format is not supported' } : { json: { n: 4 } }));
  expect(await ask('g')).toEqual({ n: 4 });
  expect(ai.calls).toHaveLength(3);
  ai.calls.length = 0;
  await ask('g2');
  expect(ai.calls).toHaveLength(1);
});
it('never passes the budget, even with many requests at once', async () => {
  await t.prisma.userBudget.updateMany({ data: { monthlyLimit: 0.1 } });
  ai.respond(() => ({ json: { n: 1 }, delayMs: 30 }));
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => code(ask(`h${i}`))));
  expect(results).toContain('ok');
  expect(results).toContain('BUDGET_EXCEEDED');
  const sum = await t.prisma.aIUsageRecord.aggregate({ _sum: { estimatedCost: true } });
  expect(Number(sum._sum.estimatedCost)).toBeLessThanOrEqual(0.1);
  expect(await t.prisma.notification.count({ where: { type: 'AI_BUDGET', title: 'AI budget used up' } })).toBe(1);
});
it('refuses prompts over the input limit before spending anything', async () => {
  expect(await code(ask('i', { input: 'x'.repeat(20_000) }))).toBe('INPUT_TOO_LARGE');
  expect(ai.calls).toHaveLength(0);
});
it('tests the connection and reports usage through the API', async () => {
  const a = await login(t);
  ai.respond(() => ({ json: { ok: true } }));
  expect((await a.post('/api/ai/test').expect(200)).body).toMatchObject({ ok: true, model: MODEL, endpoint: 'chat' });
  const s = (await a.get('/api/ai/status').expect(200)).body;
  expect(s).toMatchObject({ configured: true, model: MODEL });
  expect(s.prices[0]).toMatchObject({ lastTestOk: true });
  expect(JSON.stringify(s)).not.toContain('sk-test');
  expect((await a.get('/api/ai/usage')).body.items[0]).toMatchObject({ requestType: 'connection-test', status: 'SUCCESS' });
  expect((await a.get('/api/ai/models')).body.map((m: { id: string }) => m.id).sort()).toEqual([MODEL, RESPONSES_MODEL]);
  ai.respond(() => ({ status: 401 }));
  expect((await a.post('/api/ai/test').expect(502)).body.code).toBe('AUTHENTICATION');
  expect((await a.get('/api/ai/status')).body.prices[0].lastTestOk).toBe(false);
});
it('uses the Responses API for a model that only has that', async () => {
  const other = await startApp({ AICREDITS_API_KEY: 'sk-test', AICREDITS_BASE_URL: ai.url, AICREDITS_MODEL: RESPONSES_MODEL }, { keepData: true });
  expect(await other.app.get(AiService).generate({ userId, type: 'test', instructions: 'i', input: 'x', cacheKey: 'r', schema })).toEqual({ n: 1 });
  expect(ai.calls[0].path).toBe('/v1/responses');
  expect(ai.calls[0].body).toMatchObject({ max_output_tokens: 800, store: false });
  await other.close();
});
it.each([['test/missing', 'MODEL_UNAVAILABLE'], ['test/off', 'MODEL_UNAVAILABLE'], ['', 'NOT_CONFIGURED']])('refuses the model "%s"', async (model, want) => {
  const other = await startApp({ AICREDITS_API_KEY: 'sk-test', AICREDITS_BASE_URL: ai.url, AICREDITS_MODEL: model }, { keepData: true });
  expect(await code(other.app.get(AiService).generate({ userId, type: 'test', instructions: 'i', input: 'x', cacheKey: model, schema }))).toBe(want);
  await other.close();
});
