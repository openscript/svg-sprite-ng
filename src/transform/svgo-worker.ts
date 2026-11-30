import { parentPort } from 'node:worker_threads';
import { optimize } from 'svgo';
import type { Config } from 'svgo';

if (!parentPort) {
  throw new Error('SVGO worker must run in a worker thread');
}

const port = parentPort;

port.on('message', ({ id, svg, config }: { id: number; svg: string; config: Config }) => {
  try {
    port.postMessage({ id, data: optimize(svg, config).data });
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error));
    const details: Record<string, string | number> = {};
    for (const key of ['reason', 'line', 'column', 'source']) {
      if (key in failure) {
        const value: unknown = Reflect.get(failure, key);
        if (typeof value === 'string' || typeof value === 'number') details[key] = value;
      }
    }
    port.postMessage({
      id,
      error: { name: failure.name, message: failure.message, stack: failure.stack, details }
    });
  }
});
