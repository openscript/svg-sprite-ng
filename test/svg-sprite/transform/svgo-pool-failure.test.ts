import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

const workers: FakeWorker[] = [];

class FakeWorker extends EventEmitter {
  readonly postMessage = vi.fn<(message: { id: number }) => void>();
  readonly ref = vi.fn<() => void>();
  readonly unref = vi.fn<() => void>();
  readonly terminate = vi.fn<() => Promise<number>>().mockResolvedValue(0);

  constructor() {
    super();
    workers.push(this);
  }
}

vi.mock('node:worker_threads', () => ({ Worker: FakeWorker }));
vi.mock('node:os', () => ({ availableParallelism: () => 2 }));

describe('SVGO worker failure handling', () => {
  it('rejects the interrupted task and dispatches waiting work to a replacement', async () => {
    const { optimizeInWorker } = await import('../../../src/transform/svgo-pool.ts');
    const first = optimizeInWorker('<svg/>', {});
    const second = optimizeInWorker('<svg/>', {});
    const error = new Error('worker crashed');
    const original = workers[0];
    if (!original) throw new Error('Expected worker');
    original.emit('error', error);
    original.emit('exit', 1);
    await expect(first).rejects.toBe(error);

    const replacement = workers[1];
    const message = replacement?.postMessage.mock.calls[0]?.[0];
    if (!replacement || !message) throw new Error('Expected replacement worker');
    replacement.emit('message', { id: message.id, data: '<svg/>' });
    await expect(second).resolves.toBe('<svg/>');
  });
});
