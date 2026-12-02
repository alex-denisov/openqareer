import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBulkLlmRuntime } from './bulkLlmRuntime';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

const FIRST_TOKEN_MS = 40;
function options(transport: typeof fetch, delays: number[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'bulk-stream-'));
  dirs.push(dir);
  return {
    databasePath: join(dir, 'app.db'),
    transport,
    delay: async (ms: number) => {
      delays.push(ms);
    },
    env: {
      OPENQAREER_OPENROUTER_API_KEY: 'secret',
      OPENQAREER_BULK_LLM_ENABLED: 'true',
      OPENQAREER_BULK_LLM_RUN_USD: '0.1',
      OPENQAREER_BULK_LLM_DAY_USD: '0.1',
      OPENQAREER_BULK_LLM_TOTAL_USD: '0.1',
      OPENQAREER_BULK_LLM_REQUEST_USD: '0.06',
      OPENQAREER_BULK_LLM_FIRST_TOKEN_MS: String(FIRST_TOKEN_MS),
    },
  };
}
const req = {
  runId: 'run',
  task: 'requirements',
  dataClass: 'public' as const,
  prefix: 'stable',
  input: 'vacancy',
};
const encoder = new TextEncoder();
const usage = {
  cost: 0.013,
  prompt_tokens: 50,
  completion_tokens: 20,
  prompt_tokens_details: { cached_tokens: 10 },
};
function chunk(extra: Record<string, unknown>) {
  return `data: ${JSON.stringify({ model: 'deepseek/deepseek-v4-flash', provider: 'DeepInfra', ...extra })}\n\n`;
}
const GOOD = [
  ': OPENROUTER PROCESSING\n\n',
  chunk({ choices: [{ delta: { content: '{"a"' } }] }),
  chunk({ choices: [{ delta: { content: ':1}' } }] }),
  chunk({ choices: [{ delta: {}, finish_reason: 'stop' }], usage }),
  'data: [DONE]\n\n',
];
function sse(parts: string[]): Response {
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const part of parts) controller.enqueue(encoder.encode(part));
        controller.close();
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}
/** Headers arrive, then nothing: the stream ends only when the client aborts. */
function silentStream(signal: AbortSignal | null | undefined): Response {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(': OPENROUTER PROCESSING\n\n'));
        signal?.addEventListener('abort', () => controller.error(signal.reason));
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}
function bodyOf(init: RequestInit | undefined) {
  return JSON.parse(String(init?.body)) as { model: string; stream?: boolean };
}

it('asks for a stream and builds the same answer as a plain response', async () => {
  let streamed: boolean | undefined;
  const runtime = createBulkLlmRuntime(
    options((async (_u, init) => {
      streamed = bodyOf(init).stream;
      return sse(GOOD);
    }) as typeof fetch),
  );
  const result = await runtime.client!.complete(req);
  expect(streamed).toBe(true);
  expect(result).toEqual({
    content: '{"a":1}',
    model: 'deepseek/deepseek-v4-flash',
    provider: 'DeepInfra',
    usage: { cost: 0.013, promptTokens: 50, cachedTokens: 10, completionTokens: 20 },
  });
  expect(runtime.status().spentUsd).toBe(0.013);
  expect(runtime.status().heldUsd).toBe(0);
  runtime.close();
});

it('cuts a call with no first token and goes on at once, without a pause or a hold', async () => {
  const models: string[] = [];
  const delays: number[] = [];
  const runtime = createBulkLlmRuntime(
    options(
      (async (_u, init) => {
        models.push(bodyOf(init).model);
        return models.length === 1 ? silentStream(init?.signal) : sse(GOOD);
      }) as typeof fetch,
      delays,
    ),
  );
  const result = await runtime.client!.complete(req);
  expect(models).toHaveLength(2);
  expect(result.content).toBe('{"a":1}');
  expect(result.fallbackReason).toBe('openrouter_first_token');
  expect(delays).toEqual([]);
  expect(runtime.status().spentUsd).toBe(0.013);
  expect(runtime.status().heldUsd).toBe(0);
  runtime.close();
});

it('cuts a call whose headers never come, and one slow call does not cool the stage', async () => {
  const models: string[] = [];
  let hang = 3;
  const runtime = createBulkLlmRuntime(
    options((async (_u, init) => {
      models.push(bodyOf(init).model);
      if (hang-- > 0)
        return new Promise<Response>((_resolve, reject) =>
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
        );
      const model = bodyOf(init).model;
      return sse(GOOD.map((part) => part.replace('deepseek/deepseek-v4-flash', model)));
    }) as typeof fetch),
  );
  await runtime.client!.complete(req); // three hangs of the head stage, then the next stage answers
  expect(models[0]).toBe(models[1]);
  expect(models[3]).not.toBe(models[0]);
  models.length = 0;
  await runtime.client!.complete(req);
  expect(models).toHaveLength(1);
  expect(runtime.status().heldUsd).toBe(0);
  runtime.close();
});

it('a stream cut after the first token frees the hold and repeats the call', async () => {
  let calls = 0;
  const runtime = createBulkLlmRuntime(
    options((async () => {
      calls += 1;
      if (calls > 1) return sse(GOOD);
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(GOOD[1]!));
            controller.error(new TypeError('terminated'));
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    }) as typeof fetch),
  );
  const result = await runtime.client!.complete(req);
  expect(calls).toBe(2);
  expect(result.content).toBe('{"a":1}');
  expect(runtime.status().spentUsd).toBe(0.013);
  expect(runtime.status().heldUsd).toBe(0);
  runtime.close();
});

it('a stream that ends without usage is a failed attempt, not a retained hold', async () => {
  let calls = 0;
  const runtime = createBulkLlmRuntime(
    options((async () => (++calls === 1 ? sse(GOOD.slice(0, 2)) : sse(GOOD))) as typeof fetch),
  );
  const result = await runtime.client!.complete(req);
  expect(calls).toBe(2);
  expect(result.usage.cost).toBe(0.013);
  expect(runtime.status().heldUsd).toBe(0);
  runtime.close();
});

it('answers 429 with the next attempt at once', async () => {
  let calls = 0;
  const delays: number[] = [];
  const runtime = createBulkLlmRuntime(
    options(
      (async () =>
        ++calls < 3
          ? new Response('', { status: 429, headers: { 'retry-after': '30' } })
          : sse(GOOD)) as typeof fetch,
      delays,
    ),
  );
  await runtime.client!.complete(req);
  expect(calls).toBe(3);
  expect(delays).toEqual([]);
  expect(runtime.status().heldUsd).toBe(0);
  runtime.close();
});
