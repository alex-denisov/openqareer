/**
 * Закрепление хоста OpenRouter за беседой консультанта (02.12, решение владельца). Пул хостов
 * модели не закреплён, и ход уходит на случайный хост: кэш префикса теряется, доля кэшированного
 * входа около 30 %. Хост, ответивший на прошлый ход, идёт следующему первым (`provider.order`);
 * при отказе OpenRouter сам берёт следующий хост пула, а закрепление переходит к нему.
 *
 * Хранится только имя хоста и время, в памяти процесса: ни реплик, ни кандидата.
 */
export const HOST_PIN_TTL_MS = 30 * 60_000;
const MAX_PINS = 5_000;

interface HostPin {
  readonly host: string;
  readonly at: number;
}

export class OpenRouterHostPins {
  private readonly pins = new Map<string, HostPin>();
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(options: { now?: () => number; ttlMs?: number; maxEntries?: number } = {}) {
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? HOST_PIN_TTL_MS;
    this.maxEntries = options.maxEntries ?? MAX_PINS;
  }

  get(key: string): string | undefined {
    const pin = this.pins.get(key);
    if (!pin) return undefined;
    if (this.now() - pin.at > this.ttlMs) {
      this.pins.delete(key);
      return undefined;
    }
    return pin.host;
  }

  set(key: string, host: string): void {
    this.pins.delete(key);
    this.pins.set(key, { host, at: this.now() });
    while (this.pins.size > this.maxEntries) {
      const oldest = this.pins.keys().next().value;
      if (oldest === undefined) break;
      this.pins.delete(oldest);
    }
  }

  clear(key: string): void {
    this.pins.delete(key);
  }

  /** Для тестов приватности: всё, что хранится. */
  snapshot(): HostPin[] {
    return [...this.pins.values()];
  }
}

/** Общее хранилище процесса: очереди Free и платного делят его, ключ у них разный по модели. */
export const sharedOpenRouterHostPins = new OpenRouterHostPins();
