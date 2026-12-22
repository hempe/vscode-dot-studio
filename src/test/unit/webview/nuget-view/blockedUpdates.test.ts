// 1.5 review nit 11: the Updates tab of a solution checked only the grouped package's first version; the backend lists the package
// when any project's version has an update. Project A [4.1.0] (blocked) + project B 4.0.0: the row lost its target with a source chosen.
import { pendingUpdate, updateTarget } from '../../../../webview/nuget-view/blockedUpdates';
import type { LocalNuGetPackage } from '../../../../webview/nuget-view/shared';

const pkg = (currentVersion: string, written: string[], versions = ['4.0.0', '4.1.0', '4.2.0']): LocalNuGetPackage => ({
    id: 'Serilog',
    currentVersion,
    versions,
    projects: written.map((version, i) => ({ name: `P${i}`, path: `/s/P${i}.csproj`, framework: 'net10.0', packages: [{ id: 'serilog', currentVersion: version }] })),
} as unknown as LocalNuGetPackage);

describe('the update of a package used by several projects', () => {
    it('a blocked first project and an older second one: the second one\'s update', () => {
        const grouped = pkg('[4.1.0]', ['[4.1.0]', '4.0.0']);
        expect(pendingUpdate(grouped, false)).toEqual({ from: '4.0.0', to: '4.2.0' });
        expect(updateTarget(grouped, false)).toBe('4.2.0');
    });

    it('every project blocked: none', () => {
        expect(pendingUpdate(pkg('[4.1.0]', ['[4.1.0]', '[4.0.0]']), false)).toBeUndefined();
    });

    it('a range in one project: the newest it allows when that is the newest update', () => {
        expect(pendingUpdate(pkg('[4.0.0,4.2.0)', ['[4.0.0,4.2.0)', '4.1.0']), false)).toEqual({ from: '4.1.0', to: '4.2.0' });
        expect(pendingUpdate(pkg('[4.0.0,4.2.0)', ['[4.0.0,4.2.0)']), false)).toEqual({ from: '[4.0.0,4.2.0)', to: '4.1.0' });
    });

    it('a project package without projects: its own version', () => {
        const single = { id: 'Serilog', currentVersion: '4.0.0', versions: ['4.0.0', '4.2.0'] } as unknown as LocalNuGetPackage;
        expect(pendingUpdate(single, false)).toEqual({ from: '4.0.0', to: '4.2.0' });
    });
});
