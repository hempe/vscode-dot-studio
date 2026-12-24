import { describe, expect, test, vi } from "vitest";
import { render, screen } from '@testing-library/react';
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
import { installAction } from '../../../../webview/nuget-view/versionLabels';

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
