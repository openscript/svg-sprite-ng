import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { SvgSpriter } from '../../../src/index.ts';
import { isSerializable, optimizeInWorker } from '../../../src/transform/svgo-pool.ts';

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><!-- remove --><path d="M0 0h1"/></svg>';

describe('SVGO worker pool', () => {
  it('runs real optimizations asynchronously and handles concurrent jobs', async () => {
    let eventLoopTurn = false;
    const jobs = Array.from({ length: 6 }, () => optimizeInWorker(svg, {}));
    setImmediate(() => {
      eventLoopTurn = true;
    });
    const results = await Promise.all(jobs);

    expect(eventLoopTurn).toBe(true);
    expect(results).toHaveLength(6);
    expect(results.every((result) => !result.includes('<!-- remove -->'))).toBe(true);
  });

  it('rejects invalid SVGs and continues processing subsequent work', async () => {
    await expect(optimizeInWorker('<svg>', {})).rejects.toThrow('Unclosed root tag');
    await expect(optimizeInWorker('<svg>', {})).rejects.toMatchObject({
      name: 'SvgoParserError',
      reason: 'Unclosed root tag',
      line: 1,
      column: 5,
      source: '<svg>'
    });
    await expect(optimizeInWorker(svg, {})).resolves.toContain('<svg');
  });

  it('runs function-based plugins on the main thread and supports repeated compiles', async () => {
    const plugin = {
      name: 'custom-plugin',
      fn: () => ({
        element: {
          enter: (node: { name: string; attributes: Record<string, string> }) => {
            if (node.name === 'svg') node.attributes['data-custom'] = 'yes';
          }
        }
      })
    };
    const spriter = new SvgSpriter({
      log: false,
      shape: { dest: 'shapes', transform: [{ svgo: { plugins: [plugin] } }] }
    });
    spriter.add('/icons/a.svg', 'a.svg', svg);
    const first = await spriter.compile();
    expect(first.result.shapes?.[0]?.contents.toString()).toContain('data-custom="yes"');
    spriter.add('/icons/b.svg', 'b.svg', svg);
    const second = await spriter.compile();
    expect(second.result.shapes).toHaveLength(2);
  });

  it('only sends plain data across the worker boundary', () => {
    expect(isSerializable({ plugins: ['cleanupIds'], nested: [true, null] })).toBe(true);
    expect(isSerializable({ fn() {} })).toBe(false);
    expect(isSerializable({ value: /x/ })).toBe(false);
    expect(isSerializable(Object.create(null))).toBe(false);
    expect(isSerializable(Object.defineProperty({}, 'hidden', { value: 1 }))).toBe(false);
    expect(
      isSerializable({
        get value() {
          return 'x';
        }
      })
    ).toBe(false);
  });

  it('keeps the process alive for work but not for idle workers', async () => {
    const moduleUrl = new URL('../../../src/transform/svgo-pool.ts', import.meta.url).href;
    const script = `import { optimizeInWorker } from ${JSON.stringify(moduleUrl)};
      const result = await optimizeInWorker(${JSON.stringify(svg)}, {});
      console.log(String(result.includes('<svg')));`;
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['--input-type=module', '-e', script],
      { timeout: 10_000, env: { ...process.env, FORCE_COLOR: '2' } }
    );
    expect(stdout.trim()).toBe('true');
  });
});
