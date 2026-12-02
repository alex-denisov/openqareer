/**
 * Streaming of a background call (02.12): the stream is read into the same object a plain
 * `/chat/completions` answer is, so the validator and the ledger do not change. A host that gives no
 * first token in time is cut (it is the slow host, not the model) and the call goes to the next one.
 */
export class FirstTokenTimeout extends Error {
  constructor() {
    super('No first token in time');
    this.name = 'FirstTokenTimeout';
  }
}
/** The stream ended before its usage chunk: the answer is incomplete and its price unknown. */
export class StreamTruncated extends Error {
  constructor() {
    super('Stream ended without usage');
    this.name = 'StreamTruncated';
  }
}

/** Aborts the request when no token arrives within `ms`; `clear` is called with the first one. */
export interface FirstTokenGuard {
  readonly signal: AbortSignal;
  readonly timedOut: boolean;
  clear(): void;
}
export function firstTokenGuard(ms: number): FirstTokenGuard {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);
  return {
    signal: controller.signal,
    get timedOut() {
      return timedOut;
    },
    clear: () => clearTimeout(timer),
  };
}

interface StreamChunk {
  model?: unknown;
  provider?: unknown;
  usage?: unknown;
  error?: unknown;
  choices?: Array<{ delta?: { content?: unknown; reasoning?: unknown } }>;
}

function parseChunk(line: string): StreamChunk | 'done' | undefined {
  if (!line.startsWith('data:')) return undefined; // comments (`: OPENROUTER PROCESSING`) are no token
  const payload = line.slice(5).trim();
  if (payload === '[DONE]') return 'done';
  try {
    const parsed: unknown = JSON.parse(payload);
    return typeof parsed === 'object' && parsed !== null ? (parsed as StreamChunk) : undefined;
  } catch {
    return undefined;
  }
}

/** The pieces of one streamed answer; `take` reads one SSE line. */
class StreamAnswer {
  content = '';
  finished = false;
  private model: unknown;
  private provider: unknown;
  private usage: unknown;
  private error: unknown;
  constructor(private readonly guard: FirstTokenGuard) {}
  take(raw: string): void {
    const chunk = parseChunk(raw.trim());
    if (chunk === 'done') {
      this.finished = true;
      return;
    }
    if (!chunk) return;
    this.model = chunk.model ?? this.model;
    this.provider = chunk.provider ?? this.provider;
    this.usage = chunk.usage ?? this.usage;
    this.error = chunk.error ?? this.error;
    const delta = chunk.choices?.[0]?.delta;
    if (typeof delta?.content === 'string' && delta.content) {
      this.content += delta.content;
      this.guard.clear();
    } else if (typeof delta?.reasoning === 'string' && delta.reasoning) this.guard.clear();
  }
  /** A host's `error` chunk becomes the `{ error }` body of a plain failure; no usage is a cut stream. */
  body(): unknown {
    if (this.error !== undefined) return { error: this.error as object };
    if (this.usage === undefined) throw new StreamTruncated();
    return {
      model: this.model,
      provider: this.provider,
      choices: [{ message: { content: this.content } }],
      usage: this.usage,
    };
  }
}

/**
 * Reads an SSE answer into the object of a plain completion. The first content or reasoning delta
 * counts as the first token; a stream that ends with no usage throws `StreamTruncated`.
 */
export async function readCompletionStream(
  response: Response,
  guard: FirstTokenGuard,
): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new StreamTruncated();
  const decoder = new TextDecoder();
  const answer = new StreamAnswer(guard);
  let buffer = '';
  try {
    while (!answer.finished) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      lines.forEach((line) => answer.take(line));
    }
    if (buffer) answer.take(buffer);
  } catch (failure) {
    if (guard.timedOut) throw new FirstTokenTimeout();
    throw failure;
  } finally {
    guard.clear();
    await reader.cancel().catch(() => undefined);
  }
  return answer.body();
}
