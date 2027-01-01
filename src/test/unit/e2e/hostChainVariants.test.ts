// The chain with vscode-roslyn-host as the only C# provider: its steps read the projects the host's server loaded from its log
// (helpers/host-loads.mjs), and a failure that is a gap of the host (no GitHub issue of ours) is XFAIL with the gap's name
import { describe, expect, it } from 'vitest';
import * as path from 'path';
import { pathToFileURL } from 'url';

const chain = path.resolve(__dirname, '../../e2e/chain');
const load = async <T>(file: string): Promise<T> => import(pathToFileURL(path.join(chain, file)).href) as Promise<T>;

const LOG = [
    '[project/open] [LanguageServerProjectSystem] Successfully completed load of /w/src/Shop.Core/Shop.Core.csproj',
    '[project/open] [LanguageServerProjectSystem] Successfully completed load of /w/src/Shop.Web/Shop.Web.csproj',
    '[project/open] [LanguageServerProjectSystem] Completed (re)load of 2 project(s) in 00:00:01.2',
    '[workspace/didChangeWatchedFiles] [LanguageServerProjectSystem] Successfully completed load of C:\\w\\src\\Shop.Web\\Shop.Web.csproj',
    '[workspace/didChangeWatchedFiles] [LanguageServerProjectSystem] Completed (re)load of 1 project(s) in 00:00:00.4',
    '[project/open] [LanguageServerProjectSystem] Successfully completed load of /w/src/Shop.Worker/Shop.Worker.csproj',
].join('\n');

describe('host-loads.mjs', () => {
    it('lists the projects of each completed load after a count, not a load still running', async () => {
        const { completedLoads, loadsAfter, loadedExactly } = await load<{
            completedLoads(log: string): number; loadsAfter(log: string, before: number): string[][]; loadedExactly(loads: string[][], projects: string[]): boolean;
        }>('helpers/host-loads.mjs');
        expect(completedLoads(LOG)).toBe(2);
        expect(loadsAfter(LOG, 0)).toEqual([['Shop.Core.csproj', 'Shop.Web.csproj'], ['Shop.Web.csproj']]);
        expect(loadsAfter(LOG, 1)).toEqual([['Shop.Web.csproj']]);
        expect(loadedExactly(loadsAfter(LOG, 0), ['Shop.Web.csproj', 'Shop.Core.csproj'])).toBe(true);
        expect(loadedExactly(loadsAfter(LOG, 1), ['Shop.Web.csproj', 'Shop.Core.csproj'])).toBe(false);
    });
});

describe('a known issue of a tool under us', () => {
    it('is XFAIL with the gap\'s name when the record fails, a pass that says so when it passes; a number stays #N', async () => {
        const { addKnownIssue, recordOf } = await load<{ addKnownIssue(r: Map<string, unknown>, s: string, i: unknown, w: string): void; recordOf(r: Map<string, unknown>, s: string): { ok: boolean; detail?: string; knownIssue?: unknown } }>('runner/records.mjs');
        const records = new Map<string, unknown>([['a', { ok: false, details: ['loaded'], count: 1 }], ['b', { ok: true, details: [], count: 1 }], ['c', { ok: false, details: [], count: 1 }]]);
        addKnownIssue(records, 'a', 'host: on-demand load', 'the server loads it');
        addKnownIssue(records, 'b', 'host: on-demand load', 'the server loads it');
        addKnownIssue(records, 'c', 132, 'source-built SDK');
        expect(recordOf(records, 'a')).toEqual({ ok: true, knownIssue: 'host: on-demand load', detail: 'host: on-demand load the server loads it: loaded' });
        expect(recordOf(records, 'b').detail).toBe('(known issue host: on-demand load did not show)');
        expect(recordOf(records, 'c').detail).toBe('#132 source-built SDK');
    });
});
