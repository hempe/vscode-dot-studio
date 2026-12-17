import * as path from 'path';
import { clearsCoverageForFileChange, clearsCoverageForTask, isHotReloadTerminal } from '../../../../../services/testing/codeCoverage/coverageClearing';

describe('clearsCoverageForTask', () => {
    it('build, rebuild and clean of the solution or a project, and F5\'s build', () => {
        expect(clearsCoverageForTask({ type: 'shinobi-dotnet', action: 'build' }, 'build Shop')).toBe(true);
        expect(clearsCoverageForTask({ type: 'shinobi-dotnet', action: 'rebuild' }, 'rebuild Shop')).toBe(true);
        expect(clearsCoverageForTask({ type: 'shinobi-dotnet', action: 'clean' }, 'clean Shop')).toBe(true);
        expect(clearsCoverageForTask({ type: 'process' }, 'StartupPreBuild')).toBe(true);
    });

    it('not restore, publish, pack or other tasks', () => {
        expect(clearsCoverageForTask({ type: 'shinobi-dotnet', action: 'restore' }, 'restore Shop')).toBe(false);
        expect(clearsCoverageForTask({ type: 'shinobi-dotnet', action: 'publish' }, 'publish Shop')).toBe(false);
        expect(clearsCoverageForTask({ type: 'shinobi-dotnet', action: 'pack' }, 'pack Shop')).toBe(false);
        expect(clearsCoverageForTask({ type: 'npm' }, 'build')).toBe(false);
    });
});

describe('isHotReloadTerminal', () => {
    it('the "<project> (watch)" terminal of Start with dotnet watch (Hot Reload)', () => {
        expect(isHotReloadTerminal('Shop.Web (watch)')).toBe(true);
        expect(isHotReloadTerminal('bash')).toBe(false);
        expect(isHotReloadTerminal('watch')).toBe(false);
    });
});

describe('clearsCoverageForFileChange', () => {
    const now = 100000;
    const source = path.normalize('/repo/Calc/Calculator.cs');

    it('a source file changed on disk (a pull, a branch switch)', () => {
        expect(clearsCoverageForFileChange(source, new Map(), now)).toBe(true);
    });

    it('not a file saved in the editor a moment ago (editing does not clear)', () => {
        expect(clearsCoverageForFileChange(source, new Map([[source, now - 1000]]), now)).toBe(false);
        expect(clearsCoverageForFileChange(source, new Map([[source, now - 60000]]), now)).toBe(true);
    });

    it('not build output, test results or the git folder', () => {
        for (const file of ['/repo/Calc/obj/Debug/net8.0/Calc.AssemblyInfo.cs', '/repo/Calc/bin/Debug/x.cs', '/repo/TestResults/a/x.cs', '/repo/.git/x.cs']) {
            expect(clearsCoverageForFileChange(path.normalize(file), new Map(), now)).toBe(false);
        }
    });
});
