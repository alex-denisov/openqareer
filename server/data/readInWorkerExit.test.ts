import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';

// A worker that dies without posting (out of memory, killed) must not leave its reader waiting.
vi.mock('node:worker_threads', () => ({
  Worker: class extends EventEmitter {
    constructor() {
      super();
      setImmediate(() => this.emit('exit', 1));
    }
    terminate() {
      return Promise.resolve(0);
    }
  },
}));

it('B702: поток, вышедший без ответа, отклоняет чтение', async () => {
  const { readInWorker } = await import('./readInWorker');
  const database = { location: () => '/tmp/any.sqlite' } as unknown as Parameters<typeof readInWorker>[0];
  await expect(readInWorker(database, 'SELECT 1')).rejects.toThrow(/exited with code 1/);
});
