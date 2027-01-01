/**
 * scripts/ci/retry.mjs: downloads in CI (the Marketplace, open-vsx.org) are tried again on a 5xx answer or a network error, a few times
 * within a deadline; anything else fails at once (Windows CI 53180295297: "Server returned 503" from `code --install-extension`).
 */
import { describe, expect, it } from 'vitest';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

type Retry = {
    isTransient(error: unknown): boolean;
    withRetry<T>(what: string, fn: (attempt: number) => Promise<T> | T, options?: {
        tries?: number; deadlineMs?: number; pausesMs?: number[]; log?: (line: string) => void; sleep?: (ms: number) => Promise<void>; now?: () => number;
    }): Promise<T>;
};
const load = async () => await import(pathToFileURL(join(resolve(__dirname, '../../../../scripts/ci'), 'retry.mjs')).href) as Retry;

describe('isTransient', () => {
    it.each([
        ['an HTTP 503', Object.assign(new Error('x: 503'), { status: 503 })],
        ['an HTTP 502', Object.assign(new Error('x: 502'), { status: 502 })],
        ['the VS Code CLI\'s "Server returned 503"', Object.assign(new Error('code --install-extension: exit 1'), { output: 'Error while installing extensions: Server returned 503\n' })],
        ['fetch\'s network error', Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) })],
        ['a DNS failure', Object.assign(new Error('getaddrinfo EAI_AGAIN open-vsx.org'), { code: 'EAI_AGAIN' })],
        ['undici\'s socket error', Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) })],
    ])('%s is tried again', async (_name, error) => {
        expect((await load()).isTransient(error)).toBe(true);
    });

    it.each([
        ['an HTTP 404', Object.assign(new Error('x: 404'), { status: 404 })],
        ['an HTTP 401', Object.assign(new Error('x: 401'), { status: 401 })],
        ['a wrong checksum', new Error('x: SHA-256 abc, expected def; not installed')],
        ['an unknown extension', Object.assign(new Error('exit 1'), { output: "Extension 'ms-dotnettools.csharpx' not found." })],
        ['nothing', undefined],
    ])('%s fails at once', async (_name, error) => {
        expect((await load()).isTransient(error)).toBe(false);
    });
});

describe('withRetry', () => {
    const fake = () => {
        let clock = 0;
        const pauses: number[] = [];
        const lines: string[] = [];
        return { pauses, lines, options: { now: () => clock, sleep: async (ms: number) => { pauses.push(ms); clock += ms; }, log: (line: string) => lines.push(line) } };
    };
    const unavailable = () => Object.assign(new Error('Server returned 503'), { status: 503 });

    it('a 503 then success: the second try\'s result, the retry logged', async () => {
        const { withRetry } = await load();
        const f = fake();
        let calls = 0;
        const result = await withRetry('Installing x', () => { if (++calls === 1) throw unavailable(); return 'ok'; }, f.options);
        expect(result).toBe('ok');
        expect(calls).toBe(2);
        expect(f.pauses).toEqual([5_000]);
        expect(f.lines).toEqual([expect.stringMatching(/^Installing x failed \(try 1 of 3: Server returned 503\); again in 5 s$/)]);
    });

    it('three 503s: the last error thrown after three tries', async () => {
        const { withRetry } = await load();
        const f = fake();
        let calls = 0;
        await expect(withRetry('x', () => { calls++; throw unavailable(); }, f.options)).rejects.toThrow('Server returned 503');
        expect(calls).toBe(3);
        expect(f.pauses).toEqual([5_000, 20_000]);
    });

    it('a 404 fails at once, no retry', async () => {
        const { withRetry } = await load();
        const f = fake();
        let calls = 0;
        await expect(withRetry('x', () => { calls++; throw Object.assign(new Error('x: 404'), { status: 404 }); }, f.options)).rejects.toThrow('404');
        expect(calls).toBe(1);
        expect(f.pauses).toEqual([]);
    });

    it('no retry that would start after the deadline', async () => {
        const { withRetry } = await load();
        const f = fake();
        let calls = 0;
        await expect(withRetry('x', () => { calls++; throw unavailable(); }, { ...f.options, deadlineMs: 10_000 })).rejects.toThrow('503');
        // the first pause (5 s) fits in 10 s, the second (20 s) does not
        expect(calls).toBe(2);
    });
});
