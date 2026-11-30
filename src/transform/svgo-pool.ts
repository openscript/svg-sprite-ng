import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import type { Config } from 'svgo';

interface Task {
  id: number;
  svg: string;
  config: Config;
  resolve: (data: string) => void;
  reject: (error: Error) => void;
}

type WorkerResult =
  | { id: number; data: string; error?: never }
  | {
      id: number;
      error: {
        name: string;
        message: string;
        stack?: string;
        details: Record<string, string | number>;
      };
      data?: never;
    };

const poolSize = Math.max(1, Math.min(4, availableParallelism() - 1));
const workerUrl = new URL(
  import.meta.url.endsWith('.ts') ? './svgo-worker.ts' : './svgo-worker.js',
  import.meta.url
);
const workers = new Set<Worker>();
const idle: Worker[] = [];
const waiting: Task[] = [];
const active = new Map<Worker, Task>();
let nextId = 0;

/** Whether a configuration can cross a worker boundary without changing its meaning. */
export function isSerializable(value: unknown, seen: Set<object> = new Set<object>()): boolean {
  if (value === null || typeof value !== 'object') {
    return typeof value !== 'function' && typeof value !== 'symbol';
  }
  if (seen.has(value)) return true;
  seen.add(value);

  const prototype: unknown = Object.getPrototypeOf(value);
  const array = Array.isArray(value);
  if (prototype !== (array ? Array.prototype : Object.prototype)) return false;
  if (Object.getOwnPropertySymbols(value).length > 0) return false;
  return Object.entries(Object.getOwnPropertyDescriptors(value)).every(
    ([key, descriptor]) =>
      (descriptor.enumerable || (array && key === 'length')) &&
      'value' in descriptor &&
      isSerializable(descriptor.value, seen)
  );
}

function removeWorker(worker: Worker, error: Error): void {
  if (!workers.delete(worker)) return;
  const index = idle.indexOf(worker);
  if (index !== -1) idle.splice(index, 1);
  const task = active.get(worker);
  active.delete(worker);
  task?.reject(error);
  dispatch();
}

function createWorker(): Worker {
  const execArgv = process.execArgv.filter(
    (argument, index, args) =>
      argument !== '--input-type' &&
      !argument.startsWith('--input-type=') &&
      args[index - 1] !== '--input-type'
  );
  const worker = new Worker(workerUrl, { execArgv });
  workers.add(worker);
  worker.on('message', (result: WorkerResult) => {
    const task = active.get(worker);
    if (!task || task.id !== result.id) {
      removeWorker(worker, new Error('Unexpected SVGO worker response'));
      void worker.terminate();
      return;
    }

    active.delete(worker);
    idle.push(worker);
    worker.unref();
    if (result.error) {
      const error = new Error(result.error.message);
      error.name = result.error.name;
      if (result.error.stack) error.stack = result.error.stack;
      Object.assign(error, result.error.details);
      task.reject(error);
    } else {
      task.resolve(result.data);
    }
    dispatch();
  });
  worker.on('error', (error) =>
    removeWorker(worker, error instanceof Error ? error : new Error(String(error)))
  );
  worker.on('exit', (code) =>
    removeWorker(worker, new Error(`SVGO worker exited unexpectedly (code ${code})`))
  );
  worker.unref();
  return worker;
}

function dispatch(): void {
  while (waiting.length > 0) {
    let worker = idle.shift();
    if (!worker) {
      if (workers.size >= poolSize) return;
      try {
        worker = createWorker();
      } catch (error) {
        const task = waiting.shift();
        task?.reject(error instanceof Error ? error : new Error(String(error)));
        continue;
      }
    }
    const task = waiting.shift();
    if (!task) {
      idle.push(worker);
      return;
    }
    active.set(worker, task);
    worker.ref();
    try {
      // Worker threads do not use browser postMessage's targetOrigin.
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      worker.postMessage({ id: task.id, svg: task.svg, config: task.config });
    } catch (error) {
      active.delete(worker);
      idle.push(worker);
      worker.unref();
      task.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }
}

export function optimizeInWorker(svg: string, config: Config): Promise<string> {
  return new Promise((resolve, reject) => {
    waiting.push({ id: nextId++, svg, config, resolve, reject });
    dispatch();
  });
}
