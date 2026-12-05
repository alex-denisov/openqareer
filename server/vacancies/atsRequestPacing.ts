import { randomInt } from 'node:crypto';
import { atsBoardContract, type AtsProvider } from './atsBoardAdapters';

interface RequestQueueState {
  queue: Promise<void>;
  lastStartedAt: number;
  pausedUntil: number;
}

const JITTER_MIN_MS = 100;
const JITTER_MAX_MS = 300;
const requests = new Map<AtsProvider, RequestQueueState>();

function stateFor(provider: AtsProvider): RequestQueueState {
  let state = requests.get(provider);
  if (!state) {
    state = { queue: Promise.resolve(), lastStartedAt: 0, pausedUntil: 0 };
    requests.set(provider, state);
  }
  return state;
}

function retryAfterMs(value: string | null, nowMs: number): number {
  if (!value) return 60_000;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const at = Date.parse(value);
  return Number.isFinite(at) && at > nowMs ? at - nowMs : 60_000;
}

/** Serializes provider requests, enforces the declared gap, and honors 429 cooldowns. */
export async function withAtsRequest<T>(
  provider: AtsProvider,
  request: () => Promise<T>,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => number = Date.now,
): Promise<T> {
  const state = stateFor(provider);
  const prior = state.queue;
  let release!: () => void;
  state.queue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prior;
  try {
    const gapMs = atsBoardContract(provider).minRequestIntervalMs ?? 0;
    const nowMs = now();
    const waitMs = Math.max(state.lastStartedAt + gapMs - nowMs, state.pausedUntil - nowMs, 0);
    const jitterMs =
      gapMs > 0 || state.pausedUntil > nowMs ? randomInt(JITTER_MIN_MS, JITTER_MAX_MS + 1) : 0;
    if (waitMs > 0 || jitterMs > 0) await sleep(waitMs + jitterMs);
    state.lastStartedAt = now();
    try {
      return await request();
    } catch (error) {
      const sourceError = error as Error & {
        statusCode?: number;
        headers?: { get(name: string): string | null };
      };
      if (sourceError.statusCode === 429) {
        state.pausedUntil = Math.max(
          state.pausedUntil,
          now() + retryAfterMs(sourceError.headers?.get('retry-after') ?? null, now()),
        );
      }
      throw error;
    }
  } finally {
    release();
  }
}
