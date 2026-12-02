import { describe, expect, it, vi } from 'vitest';
import {
  LlmLinkedinDraftWriter,
  QueuedLinkedinDraftWriter,
  LINKEDIN_DRAFT_BUDGET_MS,
  buildLinkedinDraftWriter,
} from './linkedinDraftWriter';
const input = {
  kind: 'post' as const,
  topic: 'Мой опыт',
  profileHeadline: 'Руководитель',
  facts: [{ ref: 'f1', statement: 'Создал команду' }],
};
describe('LinkedIn draft writer', () => {
  it('returns model text with a strict JSON schema and candidate facts', async () => {
    const create = vi
      .fn()
      .mockResolvedValue({ choices: [{ message: { content: '{"text":"Я создал команду."}' } }] });
    const writer = new LlmLinkedinDraftWriter({
      apiKey: 'fake',
      model: 'fake',
      client: { chat: { completions: { create } } },
    });
    await expect(writer.writeDraft(input)).resolves.toEqual({ text: 'Я создал команду.' });
    expect(create.mock.calls[0][0].response_format.json_schema.strict).toBe(true);
    expect(JSON.parse(create.mock.calls[0][0].messages[1].content).facts).toEqual(input.facts);
  });
});

it('clips a long comment at a complete sentence', async () => {
  const text = 'Я создал команду. Я делюсь опытом. ' + 'Длинный хвост '.repeat(60);
  const create = vi
    .fn()
    .mockResolvedValue({ choices: [{ message: { content: JSON.stringify({ text }) } }] });
  const writer = new LlmLinkedinDraftWriter({
    apiKey: 'fake',
    model: 'fake',
    client: { chat: { completions: { create } } },
  });
  await expect(writer.writeDraft({ ...input, kind: 'comment' })).resolves.toEqual({
    text: 'Я создал команду. Я делюсь опытом.',
  });
});
it('reports unavailable when no provider is configured', async () => {
  await expect(buildLinkedinDraftWriter({}).writeDraft(input)).rejects.toMatchObject({
    code: 'draft_writer_unavailable',
  });
});
it('stops waiting when the common budget expires', async () => {
  const stage = { writeDraft: () => new Promise<{ text: string }>(() => undefined) };
  await expect(new QueuedLinkedinDraftWriter([stage], 5).writeDraft(input)).rejects.toMatchObject({
    code: 'draft_writer_unavailable',
  });
});
it('uses Gemini JSON transport for candidate drafts', async () => {
  const { GeminiLinkedinDraftWriter } = await import('./linkedinDraftWriter');
  const fetchImpl = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: '{"text":"Я создал команду."}' }] } }],
      }),
      { status: 200 },
    ),
  );
  const writer = new GeminiLinkedinDraftWriter({
    apiKey: 'fake',
    model: 'fake',
    baseUrl: 'https://example.test',
    fetchImpl,
  });
  await expect(writer.writeDraft(input)).resolves.toEqual({ text: 'Я создал команду.' });
  expect(
    JSON.parse(fetchImpl.mock.calls[0][1].body).generationConfig.responseJsonSchema
      .additionalProperties,
  ).toBe(false);
});
it('rejects invalid model JSON through the public writer error', async () => {
  const create = vi
    .fn()
    .mockResolvedValue({ choices: [{ message: { content: '{"text":"","extra":true}' } }] });
  const writer = new LlmLinkedinDraftWriter({
    apiKey: 'fake',
    model: 'fake',
    client: { chat: { completions: { create } } },
  });
  await expect(writer.writeDraft(input)).rejects.toMatchObject({
    code: 'draft_writer_unavailable',
  });
});
it('falls back to the next configured writer after a provider refusal', async () => {
  const first = { writeDraft: vi.fn().mockRejectedValue(new Error('refused')) };
  const second = { writeDraft: vi.fn().mockResolvedValue({ text: 'Я создал команду.' }) };
  await expect(new QueuedLinkedinDraftWriter([first, second]).writeDraft(input)).resolves.toEqual({
    text: 'Я создал команду.',
  });
});
it('clips a long post at the last complete sentence within 1300 characters', async () => {
  const text = 'Я создал команду. Я делюсь опытом. ' + 'Следующее предложение '.repeat(90);
  const create = vi
    .fn()
    .mockResolvedValue({ choices: [{ message: { content: JSON.stringify({ text }) } }] });
  const writer = new LlmLinkedinDraftWriter({
    apiKey: 'fake',
    model: 'fake',
    client: { chat: { completions: { create } } },
  });
  await expect(writer.writeDraft(input)).resolves.toEqual({
    text: 'Я создал команду. Я делюсь опытом.',
  });
});
it('does not call a fallback after the total writing budget expires', async () => {
  vi.useFakeTimers();
  try {
    const first = {
      writeDraft: vi
        .fn()
        .mockImplementation(
          () => new Promise((_, reject) => setTimeout(() => reject(new Error('late refusal')), 30)),
        ),
    };
    const fallback = { writeDraft: vi.fn().mockResolvedValue({ text: 'Я создал команду.' }) };
    const writing = new QueuedLinkedinDraftWriter([first, fallback], 10).writeDraft(input);
    const rejected = expect(writing).rejects.toMatchObject({ code: 'draft_writer_unavailable' });
    await vi.advanceTimersByTimeAsync(10);
    await rejected;
    await vi.advanceTimersByTimeAsync(30);
    expect(fallback.writeDraft).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('gives a draft a longer budget than a cover letter, so a 1300-character post can finish', () => {
  // Прод 04.10: оба черновика падали ровно на 9 с бюджета сопроводительного письма.
  expect(LINKEDIN_DRAFT_BUDGET_MS).toBeGreaterThanOrEqual(30_000);
});
it('keeps the last stage error as the cause when every stage fails', async () => {
  const failing = { writeDraft: () => Promise.reject(new Error('vertex 400')) };
  await expect(new QueuedLinkedinDraftWriter([failing]).writeDraft(input)).rejects.toMatchObject({
    cause: { message: 'vertex 400' },
  });
});

it('passes the strategy (voice, audience, topics) to the model and keeps the draft rules', async () => {
  const create = vi
    .fn()
    .mockResolvedValue({ choices: [{ message: { content: '{"text":"Я создал команду."}' } }] });
  const writer = new LlmLinkedinDraftWriter({
    apiKey: 'fake',
    model: 'fake',
    client: { chat: { completions: { create } } },
  });
  const strategy = {
    voiceSamples: ['Мы убрали сверку.'],
    audience: 'Руководители логистики',
    topics: ['Склад', 'Транспорт', 'Команда'],
  };
  await writer.writeDraft({ ...input, strategy });
  const [call] = create.mock.calls[0];
  const system = call.messages[0].content as string;
  expect(system).toContain('voiceSamples');
  expect(system).toContain('audience');
  expect(system).toContain('первого лица');
  expect(system).toContain('1300');
  expect(JSON.parse(call.messages[1].content).strategy).toEqual(strategy);
});
it('does not mention the strategy when the candidate has none', async () => {
  const create = vi
    .fn()
    .mockResolvedValue({ choices: [{ message: { content: '{"text":"Я создал команду."}' } }] });
  const writer = new LlmLinkedinDraftWriter({
    apiKey: 'fake',
    model: 'fake',
    client: { chat: { completions: { create } } },
  });
  await writer.writeDraft(input);
  expect(create.mock.calls[0][0].messages[0].content).not.toContain('voiceSamples');
});
