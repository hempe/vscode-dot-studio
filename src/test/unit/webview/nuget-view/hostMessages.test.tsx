// The NuGet manager webview fed the messages the extension sends: every type of NuGetUiCmd shows in the manager
import { beforeEach, describe, expect, it, vi } from "vitest";

import { act, fireEvent, render, screen } from '@testing-library/react';
import { NuGetUiCmd } from '../../../../types/nugetManager';

// vscrui is ESM only: plain stand-ins
vi.mock('vscrui', () => {
    const React = require('react');
    return {
        Checkbox: (p: any) => React.createElement('input', { type: 'checkbox', checked: !!p.checked, disabled: p.disabled, onChange: (e: any) => p.onChange?.(e.target.checked) }),
        Dropdown: () => null,
        Icon: () => null,
        TextField: (p: any) => React.createElement('input', { 'data-testid': 'tf', value: p.value, placeholder: p.placeholder, disabled: p.disabled, onChange: (e: any) => p.onChange?.(e.target.value), onKeyDown: p.onKeyDown }),
        Button: (p: any) => React.createElement('button', { onClick: p.onClick, disabled: p.disabled }, p.children),
        Panels: (p: any) => React.createElement('div', null,
            p.tabs.map((t: any) => React.createElement('button', { key: t.id, role: 'tab', onClick: () => p.onTabChange(t.id) }, t.label)),
            p.views.find((v: any) => v.id === p.activeTab)?.content),
    };
});
(Element.prototype as any).scrollIntoView = () => { };

const mockSent: { type: string }[] = [];
vi.mock('../../../../webview/shared/backend', async () => ({
    ...(await vi.importActual<typeof import('../../../../webview/shared/backend')>('../../../../webview/shared/backend')),
    sendToNuGetBackend: (message: { type: string }) => { mockSent.push(message); }
}));

import { App } from '../../../../webview/nuget-view/App';

const post = (data: NuGetUiCmd) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });
const pkg = (id: string, version = '1.0.0') => ({ id, currentVersion: version, version, versions: [version], description: '', authors: ['x'] });
const serilog = { ...pkg('Serilog'), projectVersions: { 'Q.csproj': ['1.0.0'] } };
const newtonsoft = pkg('Newtonsoft.Json', '12.0.1');
const newtonsoftUpdate = { ...newtonsoft, versions: ['13.0.3', '12.0.1'] };
const projects = [
    { name: 'P', path: 'P.csproj', framework: 'net8.0', packages: [{ id: 'Serilog', currentVersion: '1.0.0', projectPath: 'P.csproj', projectName: 'P' }] },
    { name: 'Q', path: 'Q.csproj', framework: 'net8.0', packages: [] },
];
/** What the manager is sent when it opens: Serilog (P installs it, Q gets it through another package) and Newtonsoft.Json with an update */
const data: NuGetUiCmd = {
    type: 'nugetData',
    payload: { installedPackages: [serilog, newtonsoft], updatesAvailable: [newtonsoftUpdate], projects, searchResults: [], sources: [{ name: 'nuget.org' }] },
};

const loadingBar = (container: HTMLElement) => container.querySelector('[style*="loading-progress"]');
const selected = (container: HTMLElement) => container.querySelector('h2')?.textContent;
const labelOf = (text: string) => screen.getAllByText((_, element) => !!element && element.textContent === text && !Array.from(element.children).some(child => child.textContent === text))[0];
/** The row of a package in the list shown */
const shownRow = (id: string) => screen.getAllByText(id).map(element => element.closest('[role=option]')).find(Boolean)?.textContent;
/** A search on Browse: the manager shows its loading bar until the host answers */
const searching = (container: HTMLElement) => {
    fireEvent.click(screen.getByRole('tab', { name: 'Browse' }));
    fireEvent.change(screen.getByTestId('tf'), { target: { value: 'serilog' } });
    fireEvent.keyDown(screen.getByTestId('tf'), { key: 'Enter' });
    expect(loadingBar(container)).not.toBeNull();
};

/** A message as the extension sends it, what the manager had before (the data loaded or not), and what it shows after */
type Recorded<M extends NuGetUiCmd> = { message: M; loaded: boolean; before?(container: HTMLElement): void; shows(container: HTMLElement): void };
// One recorded message per type: a type missing here is a compile error, so a new message needs a handler in the manager and this line
const recorded: { [K in NuGetUiCmd['type']]: Recorded<Extract<NuGetUiCmd, { type: K }>> } = {
    nugetData: {
        message: data as Extract<NuGetUiCmd, { type: 'nugetData' }>, loaded: false,
        shows: container => {
            expect(selected(container)).toBe('Serilog');
            expect(screen.getAllByText('Newtonsoft.Json').length).toBeGreaterThan(0);
            expect(loadingBar(container)).toBeNull();
        },
    },
    nugetOpenAt: {
        message: { type: 'nugetOpenAt', payload: { packageId: 'newtonsoft.json' } }, loaded: true,
        before: container => expect(selected(container)).toBe('Serilog'),
        shows: container => expect(selected(container)).toBe('Newtonsoft.Json'),
    },
    nugetSettings: {
        message: { type: 'nugetSettings', payload: { includePrerelease: false, manageSources: true } }, loaded: true,
        before: () => expect(screen.queryByRole('tab', { name: 'Sources' })).toBeNull(),
        shows: () => expect(screen.getByRole('tab', { name: 'Sources' })).toBeTruthy(),
    },
    searchResults: {
        message: { type: 'searchResults', payload: { searchResults: [pkg('Serilog.Sinks.Console'), pkg('Serilog.Sinks.File')] } }, loaded: true,
        before: searching,
        shows: container => {
            expect(screen.getByText(/^Browse \(2\)/)).toBeTruthy();
            expect(loadingBar(container)).toBeNull();
        },
    },
    error: {
        message: { type: 'error', payload: { message: 'the feed did not answer' } }, loaded: true,
        before: searching,
        shows: container => {
            expect(screen.getByRole('alert').textContent).toContain('the feed did not answer');
            expect(loadingBar(container)).toBeNull();
        },
    },
    consolidatePackages: {
        message: { type: 'consolidatePackages', payload: { consolidatePackages: [{ ...pkg('Acme.Logging'), versionsInUse: ['1.0.0', '2.0.0'] }] } }, loaded: true,
        before: () => fireEvent.click(screen.getByRole('tab', { name: 'Consolidate' })),
        shows: () => expect(screen.getAllByText('Acme.Logging').length).toBeGreaterThan(0),
    },
    installComplete: {
        message: { type: 'installComplete', payload: { success: true, packageId: 'Serilog' } }, loaded: true,
        before: searching,
        shows: container => expect(loadingBar(container)).toBeNull(),
    },
    uninstallComplete: {
        message: { type: 'uninstallComplete', payload: { success: true, packageId: 'Serilog' } }, loaded: true,
        before: searching,
        shows: container => expect(loadingBar(container)).toBeNull(),
    },
    bulkUpdateComplete: {
        message: { type: 'bulkUpdateComplete', payload: { success: false, error: 'no' } }, loaded: true,
        before: searching,
        shows: container => expect(loadingBar(container)).toBeNull(),
    },
    bulkConsolidateComplete: {
        message: { type: 'bulkConsolidateComplete', payload: { success: false, error: 'no' } }, loaded: true,
        before: searching,
        shows: container => expect(loadingBar(container)).toBeNull(),
    },
    packageIcon: {
        message: { type: 'packageIcon', payload: { packageId: 'Serilog', version: '1.0.0', iconUri: 'https://icons.example/serilog.png' } }, loaded: true,
        shows: container => expect(container.querySelector('img[src="https://icons.example/serilog.png"]')).not.toBeNull(),
    },
    packageReadme: {
        message: { type: 'packageReadme', payload: { packageId: 'Serilog', version: '1.0.0', readmeUrl: 'https://readme.example/serilog' } }, loaded: true,
        before: () => fireEvent.click(screen.getByText('README')),
        shows: () => expect(global.fetch).toHaveBeenCalledWith('https://readme.example/serilog', expect.anything()),
    },
    dependencyPaths: {
        message: {
            type: 'dependencyPaths',
            payload: { projectPath: 'Q.csproj', packageId: 'Serilog', paths: [{ framework: 'net8.0', hops: ['Acme.Core 2.0.0', 'Serilog 1.0.0'] }] },
        },
        loaded: true,
        before: () => {
            fireEvent.mouseEnter(labelOf('1.0.0 (transitive)'));
            expect(screen.getByRole('tooltip').textContent).toContain('Loading...');
        },
        shows: () => expect(screen.getByRole('tooltip').textContent).toContain('Acme.Core 2.0.0'),
    },
    vulnerabilityFix: {
        message: { type: 'vulnerabilityFix', payload: { packageId: 'Acme.Crypto', parents: [{ parentId: 'Serilog', fromVersion: '1.0.0', toVersion: '1.2.0', projects: ['P.csproj'] }], directVersion: '1.0.2', projects: ['P.csproj'] } },
        loaded: true,
        before: () => {
            // A vulnerable transitive package (#172): its details ask how to fix it
            post({ ...data, payload: { ...data.payload, transitivePackages: [{ id: 'Acme.Crypto', currentVersion: '1.0.0', projects: [], transitiveReferencedBy: ['Serilog'] }] } });
            post({ type: 'packageAdvisories', payload: { advisories: { 'acme.crypto|1.0.0': { vulnerabilities: [{ severity: 'High', url: 'https://github.com/advisories/y' }] } } } });
            fireEvent.click(screen.getByText(/Transitive packages/));
            fireEvent.click(screen.getAllByText('Acme.Crypto')[0]);
            expect(screen.getByText('Looking for a version of the packages that bring it that fixes it...')).toBeTruthy();
        },
        shows: () => expect(screen.getByText('Update Serilog to 1.2.0')).toBeTruthy(),
    },
    packageAdvisories: {
        message: { type: 'packageAdvisories', payload: { advisories: { 'newtonsoft.json|12.0.1': { vulnerabilities: [{ severity: 'High', url: 'https://github.com/advisories/x' }] } } } },
        loaded: true,
        shows: () => expect(screen.getByText('vulnerable: high')).toBeTruthy(),
    },
    packageSourceVersions: {
        message: { type: 'packageSourceVersions', payload: { packages: [{ id: 'serilog', sourceNames: ['nuget.org', 'birs'], sourceVersions: { 'nuget.org': ['1.0.0'], birs: ['2.0.0', '1.0.0'] } }] } },
        loaded: true,
        before: () => {
            // Serilog read before the feed birs answered: the list for birs has no version 2.0.0 of it yet
            post({ ...data, payload: { ...data.payload, installedPackages: [{ ...serilog, sourceName: 'nuget.org', sourceNames: ['nuget.org'], sourceVersions: { 'nuget.org': ['1.0.0'] } }], sources: [{ name: 'nuget.org' }, { name: 'birs' }] } });
            fireEvent.click(screen.getByLabelText('Package source filter'));
            fireEvent.click(screen.getByRole('option', { name: 'birs' }));
            expect(shownRow('Serilog')).not.toContain('v2.0.0');
        },
        shows: () => expect(shownRow('Serilog')).toContain('v2.0.0'),
    },
    transitiveDetails: {
        message: { type: 'transitiveDetails', payload: { packages: [{ ...pkg('Acme.Core', '2.0.0'), authors: ['Acme Corp'], projects: [] }] } },
        loaded: true,
        before: () => {
            // The lists came without the transitive packages' details from the feeds
            post({ ...data, payload: { ...data.payload, transitivePackages: [{ id: 'Acme.Core', currentVersion: '2.0.0', projects: [] }] } });
            fireEvent.click(screen.getByText(/Transitive packages/));
            expect(shownRow('Acme.Core')).not.toContain('Acme Corp');
        },
        shows: () => expect(shownRow('Acme.Core')).toContain('Acme Corp'),
    },
    packageDetails: {
        message: { type: 'packageDetails', payload: { packageId: 'Acme.Logging', details: { authors: ['Acme Corp'], description: 'Logs', sourceName: 'nuget.org', versions: ['1.0.0'] } } },
        loaded: true,
        before: () => {
            // The lists of the project files: the feeds are still asked, the row waits for its details (#224)
            post({ type: 'nugetData', payload: { ...data.payload, installedPackages: [{ id: 'Acme.Logging', currentVersion: '1.0.0', version: '1.0.0' } as any], feedsPending: 1 } });
            expect(shownRow('Acme.Logging')).toContain('Loading details...');
        },
        shows: () => {
            expect(shownRow('Acme.Logging')).not.toContain('Loading details...');
            expect(shownRow('Acme.Logging')).toContain('Acme Corp');
        },
    },
    packageSources: {
        message: { type: 'packageSources', payload: { sources: [{ name: 'Company Feed', url: 'https://pkgs.example.org/index.json', enabled: true, file: '/repo/nuget.config' }] } },
        loaded: true,
        before: () => {
            // The Sources tab shows with the setting shinobi.nuget.packageSources
            post({ ...data, payload: { ...data.payload, manageSources: true } });
            fireEvent.click(screen.getByRole('tab', { name: 'Sources' }));
        },
        shows: () => expect(screen.getByText('Company Feed')).toBeTruthy(),
    },
    sourceFolderPicked: {
        message: { type: 'sourceFolderPicked', payload: { path: '/srv/packages' } },
        loaded: true,
        before: () => {
            post({ ...data, payload: { ...data.payload, manageSources: true } });
            fireEvent.click(screen.getByRole('tab', { name: 'Sources' }));
        },
        // Browse... fills the new source's address
        shows: () => expect(screen.getByDisplayValue('/srv/packages')).toBeTruthy(),
    },
};

beforeEach(() => {
    mockSent.length = 0;
    (global as any).fetch = vi.fn(() => new Promise(() => undefined));
});

describe('the NuGet manager webview and the messages of the extension', () => {
    it.each(Object.keys(recorded) as NuGetUiCmd['type'][])('%s', type => {
        const entry = recorded[type] as Recorded<NuGetUiCmd>;
        const { container, unmount } = render(<App />);
        if (entry.loaded) {
            post(data);
        }
        entry.before?.(container);
        post(entry.message);
        entry.shows(container);
        unmount();
    });
});
