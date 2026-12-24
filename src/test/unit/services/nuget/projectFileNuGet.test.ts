// NuGet in project files (outdated underline, hover, version completion): how long it keeps the package details it looked up
vi.mock('vscode', () => ({ CodeActionKind: { QuickFix: 'quickfix' } }), { virtual: true });

import { describe, expect, it, vi } from "vitest";

import { LookupCache } from '../../../../services/nuget/lookupCache';
import { DETAILS_CACHE_TIMES } from '../../../../services/nuget/projectFileNuGet';

describe('ProjectFileNuGet package details', () => {
    it('asks a failed lookup again within a minute, a found one after the long time (#37: one failure turned the features off for 10 minutes)', async () => {
        let now = 0;
        let answer: { id: string } | null = null;
        const lookup = vi.fn(async () => answer);
        const cache = new LookupCache<{ id: string }>(lookup, DETAILS_CACHE_TIMES, () => now);
        expect(await cache.get('Serilog')).toBeNull();
        answer = { id: 'Serilog' };
        now += 60_000;
        expect(await cache.get('Serilog')).toEqual({ id: 'Serilog' });
        expect(lookup).toHaveBeenCalledTimes(2);
        now += 5 * 60_000;
        await cache.get('Serilog');
        expect(lookup).toHaveBeenCalledTimes(2);
        cache.dispose();
    });
});
