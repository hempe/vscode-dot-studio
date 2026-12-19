import { installationsOf, matchesFilter, newestVersion, toolAction, toolUpdates } from '../../../../webview/nuget-view/toolsView';
import type { ToolRow } from '../../../../types/dotnetTools';

const ef = (scope: 'local' | 'global', version: string): ToolRow => ({ id: 'dotnet-ef', currentVersion: version, scope, versions: ['11.0.0-preview.1', '10.0.1', '9.0.0', '8.0.0'] });

describe('the tools view', () => {
    it('finds the newest version, stable unless prerelease is on', () => {
        expect(newestVersion(ef('local', '8.0.0'), false)).toBe('10.0.1');
        expect(newestVersion(ef('local', '8.0.0'), true)).toBe('11.0.0-preview.1');
        expect(newestVersion({ id: 'x', currentVersion: '1.0.0' }, false)).toBeUndefined();
    });

    it('lists the installed tools with a newer version, each scope on its own', () => {
        const installed = [ef('local', '8.0.0'), ef('global', '10.0.1'), { id: 'unknown', currentVersion: '1.0.0', scope: 'global' as const }];
        expect(toolUpdates(installed, false)).toEqual([installed[0]]);
        expect(toolUpdates(installed, true)).toEqual([installed[0], installed[1]]);
    });

    it('knows where a tool is installed', () => {
        const local = ef('local', '8.0.0');
        expect(installationsOf([local, { id: 'other', currentVersion: '1', scope: 'global' }], 'Dotnet-EF')).toEqual({ local });
    });

    it('offers Install, Update (to another version, older too) or nothing for the installed version', () => {
        expect(toolAction(undefined, '10.0.1')).toBe('install');
        expect(toolAction(ef('local', '8.0.0'), '10.0.1')).toBe('update');
        expect(toolAction(ef('local', '10.0.1'), '8.0.0')).toBe('update');
        expect(toolAction(ef('local', '10.0.1'), '10.0.1')).toBe('installed');
    });

    it('filters by id, description and authors', () => {
        const row: ToolRow = { id: 'csharpier', currentVersion: '1', description: 'An opinionated code formatter', authors: ['belav'] };
        expect(matchesFilter(row, '')).toBe(true);
        expect(matchesFilter(row, 'FORMAT')).toBe(true);
        expect(matchesFilter(row, 'belav')).toBe(true);
        expect(matchesFilter(row, 'ef')).toBe(false);
    });
});
