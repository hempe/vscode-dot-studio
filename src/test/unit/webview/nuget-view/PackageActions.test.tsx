import { beforeEach, describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from '@testing-library/react';
// vscrui ships ES modules only: plain stand-ins for the controls these components use
vi.mock('vscrui', () => {
    const React = require('react');
    return {
        Dropdown: () => null,
        Button: (props: { onClick?: () => void; disabled?: boolean; children?: unknown }) =>
            React.createElement('button', { onClick: props.onClick, disabled: props.disabled }, props.children),
    };
});

import { PackageActions } from '../../../../webview/nuget-view/components/PackageActions';
import { installAction, installTargets, uninstallTargets } from '../../../../webview/nuget-view/versionLabels';

const entry = (project: string, id: string, currentVersion: string) =>
    ({ id, currentVersion, projectPath: `${project}.csproj`, projectName: project });
const projects = [
    { name: 'App', path: 'App.csproj', framework: 'net8.0', packages: [entry('App', 'Newtonsoft.Json', '13.0.1')] },
    { name: 'Lib', path: 'Lib.csproj', framework: 'net8.0', packages: [entry('Lib', 'Newtonsoft.Json', '13.0.1')] },
    { name: 'Tests', path: 'Tests.csproj', framework: 'net8.0', packages: [] },
] as any[];
const newtonsoft = { id: 'Newtonsoft.Json', currentVersion: '13.0.1', versions: ['13.0.1', '13.0.3'] } as any;

// #125: Visual Studio says Update for a package the selected projects have, disabled with their version selected
describe('the details pane\'s install button (#125)', () => {
    test('installAction: Update when every selected project has the package, the same version disabled', () => {
        expect(installAction(newtonsoft, projects, new Set(['App.csproj']), '13.0.3')).toEqual({ update: true, disabled: false });
        expect(installAction(newtonsoft, projects, new Set(['App.csproj', 'Lib.csproj']), '13.0.1')).toEqual({ update: true, disabled: true });
        expect(installAction({ ...newtonsoft, id: 'newtonsoft.json' }, projects, new Set(['App.csproj']), '13.0.1')).toEqual({ update: true, disabled: true });
    });

    test('installAction: Install when a selected project lacks it, or none is selected', () => {
        expect(installAction(newtonsoft, projects, new Set(['Tests.csproj']), '13.0.3')).toEqual({ update: false, disabled: false });
        expect(installAction(newtonsoft, projects, new Set(['App.csproj', 'Tests.csproj']), '13.0.1')).toEqual({ update: false, disabled: false });
        expect(installAction(newtonsoft, projects, new Set(), '13.0.3')).toEqual({ update: false, disabled: false });
        expect(installAction(newtonsoft, undefined, new Set(['App.csproj']), '13.0.3')).toEqual({ update: false, disabled: false });
    });

    const actions = (selected: string[], version: string | null) => (
        <PackageActions selectedPackage={newtonsoft} selectedVersion={version} selectedProjects={new Set(selected)} initializing={false} projects={projects}
            onVersionChange={vi.fn()} onInstallUpdate={vi.fn()} onUninstall={vi.fn()} getVersionOptions={() => []} />
    );
    const primary = () => screen.getAllByRole('button')[0] as HTMLButtonElement;

    test('an installed package with a newer version selected: Update, enabled', () => {
        render(actions(['App.csproj'], '13.0.3'));
        expect(primary().textContent).toBe('Update');
        expect(primary().disabled).toBe(false);
    });

    test('an installed package with its installed version selected: Update, disabled', () => {
        render(actions(['App.csproj'], null));
        expect(primary().textContent).toBe('Update');
        expect(primary().disabled).toBe(true);
    });

    test('a package the selected project does not have: Install', () => {
        render(actions(['Tests.csproj'], '13.0.3'));
        expect(primary().textContent).toBe('Install');
        expect(primary().disabled).toBe(false);
    });
});

// #150: as in Visual Studio, Uninstall is for the selected projects that have the package; Install leaves out the projects
// that already have the selected version
describe('the details pane\'s Uninstall and Install targets (#150)', () => {
    test('uninstallTargets: only the selected projects that reference the package', () => {
        expect(uninstallTargets(newtonsoft, projects, new Set(['Tests.csproj']))).toEqual([]);
        expect(uninstallTargets(newtonsoft, projects, new Set(['App.csproj', 'Tests.csproj']))).toEqual(['App.csproj']);
        expect(uninstallTargets({ ...newtonsoft, id: 'NEWTONSOFT.JSON' }, projects, new Set(['App.csproj', 'Lib.csproj']))).toEqual(['App.csproj', 'Lib.csproj']);
        expect(uninstallTargets(newtonsoft, projects, new Set())).toEqual([]);
    });

    test('uninstallTargets: without the projects\' packages (not read yet) the selection as it is', () => {
        expect(uninstallTargets(newtonsoft, undefined, new Set(['App.csproj']))).toEqual(['App.csproj']);
    });

    test('installTargets: the selected projects without the selected version', () => {
        expect(installTargets(newtonsoft, projects, new Set(['App.csproj', 'Tests.csproj']), '13.0.1')).toEqual(['Tests.csproj']);
        expect(installTargets(newtonsoft, projects, new Set(['App.csproj', 'Tests.csproj']), '13.0.3')).toEqual(['App.csproj', 'Tests.csproj']);
        expect(installTargets(newtonsoft, projects, new Set(['App.csproj', 'Lib.csproj']), '13.0.1')).toEqual([]);
        expect(installTargets(newtonsoft, undefined, new Set(['App.csproj']), '13.0.1')).toEqual(['App.csproj']);
    });

    const onUninstall = vi.fn();
    const onInstallUpdate = vi.fn();
    beforeEach(() => { onUninstall.mockReset(); onInstallUpdate.mockReset(); });
    const actions = (selected: string[], version: string | null, total = 3) => (
        <PackageActions selectedPackage={newtonsoft} selectedVersion={version} selectedProjects={new Set(selected)} initializing={false} projects={projects}
            totalProjects={total} onVersionChange={vi.fn()} onInstallUpdate={onInstallUpdate} onUninstall={onUninstall} getVersionOptions={() => []} />
    );
    const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

    test('a package the selected project does not have: Install enabled, Uninstall disabled', () => {
        render(actions(['Tests.csproj'], '13.0.3', 1));
        expect(button('Install').disabled).toBe(false);
        expect(button('Uninstall').disabled).toBe(true);
        fireEvent.click(button('Uninstall'));
        expect(onUninstall).not.toHaveBeenCalled();
    });

    test('an installed package: Uninstall enabled', () => {
        render(actions(['App.csproj'], null, 1));
        expect(button('Uninstall').disabled).toBe(false);
    });

    test('several projects, only some with the package: Uninstall enabled, removes it from those that have it', () => {
        render(actions(['App.csproj', 'Tests.csproj'], null));
        expect(button('Uninstall').disabled).toBe(false);
        fireEvent.click(button('Uninstall'));
        expect(onUninstall).toHaveBeenCalledWith(newtonsoft, ['App.csproj']);
    });

    test('several projects, none with the package: Uninstall disabled', () => {
        render(actions(['Tests.csproj'], '13.0.3'));
        expect(button('Uninstall').disabled).toBe(true);
    });

    test('several projects, one already with the selected version: Install enabled, installs into the others only', () => {
        render(actions(['App.csproj', 'Tests.csproj'], '13.0.1'));
        expect(button('Install').disabled).toBe(false);
        fireEvent.click(button('Install'));
        expect(onInstallUpdate).toHaveBeenCalledWith(newtonsoft, ['Tests.csproj'], '13.0.1');
    });

    test('every selected project with the selected version: Update disabled, Uninstall enabled', () => {
        render(actions(['App.csproj', 'Lib.csproj'], '13.0.1'));
        expect(button('Update').disabled).toBe(true);
        expect(button('Uninstall').disabled).toBe(false);
    });

    test('no project selected: both disabled', () => {
        render(actions([], '13.0.3'));
        expect(button('Install').disabled).toBe(true);
        expect(button('Uninstall').disabled).toBe(true);
    });
});
