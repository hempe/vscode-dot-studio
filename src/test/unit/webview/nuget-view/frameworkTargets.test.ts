import { LocalNuGetPackage, ProjectInfo } from '../../../../types/nuget';
import { isSelected, rowKey, targetPayload, targetsOf, toggleTarget } from '../../../../webview/nuget-view/frameworkTargets';
import { installAction, installTargets, uninstallTargets } from '../../../../webview/nuget-view/versionLabels';

/** #116: the project list's framework rows of a package a multi-targeted project references per framework */
describe('framework rows in the project list', () => {
    const serilog = { id: 'Serilog', currentVersion: '3.1.1' } as LocalNuGetPackage;
    const polly = { id: 'Polly', currentVersion: '8.0.0' } as LocalNuGetPackage;
    const lib: ProjectInfo = {
        name: 'Lib', path: '/s/Lib/Lib.csproj', framework: 'net8.0', packages: [
            { id: 'Serilog', currentVersion: '3.1.1', projectPath: '/s/Lib/Lib.csproj', projectName: 'Lib',
                frameworkRows: [{ frameworks: ['net8.0'], version: '3.1.1' }, { frameworks: ['net10.0'], version: '4.0.0' }] },
            { id: 'Polly', currentVersion: '8.0.0', projectPath: '/s/Lib/Lib.csproj', projectName: 'Lib',
                frameworkRows: [{ frameworks: ['net8.0'], version: '8.0.0' }, { frameworks: ['net10.0'] }] },
            { id: 'Newtonsoft.Json', currentVersion: '13.0.1', projectPath: '/s/Lib/Lib.csproj', projectName: 'Lib' },
        ],
    };
    const app: ProjectInfo = { name: 'App', path: '/s/App/App.csproj', framework: 'net10.0', packages: [{ id: 'Serilog', currentVersion: '3.1.1', projectPath: '/s/App/App.csproj', projectName: 'App' }] };
    const projects = [app, lib];
    const net8 = rowKey(lib.path, { frameworks: ['net8.0'] });
    const net10 = rowKey(lib.path, { frameworks: ['net10.0'] });

    it('a project with rows is a line per row; others one line', () => {
        expect(targetsOf(serilog, projects).map(target => [target.key, target.version])).toEqual([[app.path, '3.1.1'], [net8, '3.1.1'], [net10, '4.0.0']]);
        expect(targetsOf(polly, projects).map(target => [target.key, target.installed])).toEqual([[app.path, false], [net8, true], [net10, false]]);
    });

    it('the project\'s path selects its rows that have the package; a row without it only when ticked', () => {
        const selected = new Set([lib.path]);
        expect(targetsOf(polly, projects).filter(target => isSelected(target, selected)).map(target => target.key)).toEqual([net8]);
        // Update (not Install): every selected row has the package
        expect(installAction(polly, projects, selected, '8.2.0')).toEqual({ update: true, disabled: false });
        expect(installTargets(polly, projects, selected, '8.2.0')).toEqual([net8]);
    });

    it('ticking a row keeps the others as they were', () => {
        const ticked = toggleTarget(polly, projects, new Set([lib.path, app.path]), targetsOf(polly, projects)[2]);
        expect([...ticked].sort()).toEqual([app.path, net10, net8].sort());
        const unticked = toggleTarget(polly, projects, ticked, targetsOf(polly, projects)[1]);
        expect([...unticked].sort()).toEqual([app.path, net10].sort());
        // Install for net10.0 only (the row without the package): Install, not Update
        expect(installAction(polly, projects, unticked, '8.0.0')).toEqual({ update: false, disabled: false });
        expect(installTargets(polly, projects, new Set([net10]), '8.0.0')).toEqual([net10]);
    });

    it('a row with the selected version is left out of Update; Uninstall takes the rows that have the package', () => {
        const selected = new Set([lib.path]);
        expect(installTargets(serilog, projects, selected, '4.0.0')).toEqual([net8]);
        expect(installAction(serilog, projects, new Set([net10]), '4.0.0')).toEqual({ update: true, disabled: true });
        expect(uninstallTargets(polly, projects, new Set([net8, net10]))).toEqual([net8]);
    });

    it('a row key of another package still selects a project without rows', () => {
        const json = { id: 'Newtonsoft.Json', currentVersion: '13.0.1' } as LocalNuGetPackage;
        expect(uninstallTargets(json, projects, new Set([net8]))).toEqual([lib.path]);
    });

    it('sends the projects, and the frameworks of rows', () => {
        expect(targetPayload(serilog, projects, [app.path, net10])).toEqual({ projects: [app.path, lib.path], frameworks: { [lib.path]: ['net10.0'] } });
        expect(targetPayload(serilog, projects, [net8, net10])).toEqual({ projects: [lib.path], frameworks: { [lib.path]: ['net8.0', 'net10.0'] } });
        expect(targetPayload(serilog, projects, [app.path])).toEqual({ projects: [app.path] });
    });
});
