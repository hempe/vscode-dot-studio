// 1.5 review nit 11: the Updates tab of a solution checked only the grouped package's first version; the backend lists the package
// when any project's version has an update. Project A [4.1.0] (blocked) + project B 4.0.0: the row lost its target with a source chosen.
import { pendingUpdate, updateSizeOf, updateTarget } from '../../../../webview/nuget-view/blockedUpdates';
import type { LocalNuGetPackage } from '../../../../types/nuget';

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

    it('a range in one project: the newest version inside it', () => {
        expect(pendingUpdate(pkg('[4.0.0,4.2.0)', ['[4.0.0,4.2.0)']), false)).toEqual({ from: '[4.0.0,4.2.0)', to: '4.1.0' });
    });

    // check-nuget-block-updates.mjs: Directory.Packages.props writes [13.0.1,13.0.3), Override a VersionOverride 13.0.2. The row stays the
    // package's own version (the central range) and its newest version inside the range, 13.0.1 -> 13.0.2, not Override's 13.0.2 -> 13.0.3
    it('the package\'s own version has an update: that one, not a newer one of another project', () => {
        const newtonsoft = pkg('[13.0.1,13.0.3)', ['[13.0.1,13.0.3)', '13.0.2'], ['13.0.1', '13.0.2', '13.0.3']);
        expect(pendingUpdate(newtonsoft, false)).toEqual({ from: '[13.0.1,13.0.3)', to: '13.0.2' });
        expect(updateTarget(newtonsoft, false)).toBe('13.0.2');
    });

    it('the package\'s own range has nothing newer inside it: another project\'s update', () => {
        expect(pendingUpdate(pkg('[4.1.0,4.2.0)', ['[4.1.0,4.2.0)', '4.0.0']), false)).toEqual({ from: '4.0.0', to: '4.2.0' });
    });

    it('a project package without projects: its own version', () => {
        const single = { id: 'Serilog', currentVersion: '4.0.0', versions: ['4.0.0', '4.2.0'] } as unknown as LocalNuGetPackage;
        expect(pendingUpdate(single, false)).toEqual({ from: '4.0.0', to: '4.2.0' });
    });
});

// #171: Update Patch / Update Minor count and send the packages with an update of at most that size
describe('the update of at most a size', () => {
    it('a package whose newest version is a major one still has its patch and minor updates', () => {
        const serilog = pkg('4.0.0', ['4.0.0'], ['4.0.0', '4.0.3', '4.2.0', '5.0.0']);
        expect(pendingUpdate(serilog, false, 'patch')).toEqual({ from: '4.0.0', to: '4.0.3' });
        expect(pendingUpdate(serilog, false, 'minor')).toEqual({ from: '4.0.0', to: '4.2.0' });
        expect(pendingUpdate(serilog, false, 'major')).toEqual({ from: '4.0.0', to: '5.0.0' });
        expect(updateSizeOf(serilog, false)).toBe('major');
    });

    it('none of that size: none, and a blocked package has none of any size', () => {
        expect(pendingUpdate(pkg('4.0.0', ['4.0.0'], ['4.0.0', '4.1.0']), false, 'patch')).toBeUndefined();
        expect(pendingUpdate(pkg('[4.0.0]', ['[4.0.0]'], ['4.0.0', '4.0.1']), false, 'patch')).toBeUndefined();
        expect(updateSizeOf(pkg('[4.0.0]', ['[4.0.0]'], ['4.0.0', '4.0.1']), false)).toBeUndefined();
    });

    it('the size of the update the row shows', () => {
        expect(updateSizeOf(pkg('4.0.0', ['4.0.0'], ['4.0.0', '4.0.1']), false)).toBe('patch');
        expect(updateSizeOf(pkg('4.0.0', ['4.0.0'], ['4.0.0', '4.1.0']), false)).toBe('minor');
    });
});
