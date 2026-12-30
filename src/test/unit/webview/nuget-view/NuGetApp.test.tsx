// The NuGet manager keeps its search results across refreshes, walks the list it shows and says when something failed (review A3-3, A3-4, A3-6)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";


import { act, fireEvent, render, screen } from '@testing-library/react';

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

const mockSent: any[] = [];
vi.mock('../../../../webview/shared/backend', async () => ({
    ...(await vi.importActual<typeof import('../../../../webview/shared/backend')>('../../../../webview/shared/backend')),
    sendToNuGetBackend: (message: unknown) => { mockSent.push(message); }
}));

import { App } from '../../../../webview/nuget-view/App';

const post = (data: any) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });
const pkg = (id: string, description = '') => ({ id, currentVersion: '1.0.0', versions: ['1.0.0'], description, authors: ['x'] });
const project = { name: 'P', path: 'P.csproj', framework: 'net8.0', packages: [] };

const openBrowse = () => {
    const view = render(<App />);
    post({ type: 'nugetData', payload: { installedPackages: [], projects: [project], searchResults: [] } });
    fireEvent.click(screen.getByRole('tab', { name: 'Browse' }));
    return view;
};

describe('NuGet manager', () => {
    it('data of the last time is shown but read-only until the new data comes', () => {
        render(<App />);
        post({ type: 'nugetData', payload: { installedPackages: [pkg('Serilog')], projects: [project], searchResults: [], stale: true } });
        expect(screen.getAllByRole('status').map(status => status.textContent).join()).toContain('Showing the last result');
        expect(screen.getAllByText('Serilog').length).toBeGreaterThan(0);
        expect(screen.getAllByPlaceholderText('Initializing...').length).toBeGreaterThan(0);

        post({ type: 'nugetData', payload: { installedPackages: [pkg('Serilog')], projects: [project], searchResults: [] } });
        expect(screen.getAllByRole('status').map(status => status.textContent).join()).not.toContain('Showing the last result');
        expect(screen.queryAllByPlaceholderText('Initializing...')).toHaveLength(0);
    });

    it('reopened: the last lists with the note, then the lists of the project files are fresh: no note, Updates checks the sources instead of the old updates (#211)', () => {
        render(<App />);
        const outdated = { ...pkg('Serilog'), version: '1.0.0', versions: ['2.0.0', '1.0.0'], projects: [project] };
        post({ type: 'nugetData', payload: { installedPackages: [outdated], projects: [project], searchResults: [], updatesAvailable: [outdated], stale: true } });
        const notes = () => screen.queryAllByRole('status').map(status => status.textContent).join();
        expect(notes()).toContain('Showing the last result');

        post({ type: 'nugetData', payload: { installedPackages: [{ id: 'Serilog', currentVersion: '1.0.0', version: '1.0.0' }], projects: [project], searchResults: [], updatesAvailable: [], feedsPending: 1 } });
        expect(notes()).not.toContain('Showing the last result');
        expect(screen.queryAllByPlaceholderText('Initializing...')).toHaveLength(0);
        fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
        expect(screen.getByText('Checking 1 package source...')).toBeTruthy();
        expect(screen.queryByText('Serilog')).toBeNull();
    });

    it('lists the installed packages before the feeds answer, each row waiting for its details; Updates says it checks the sources (#199)', () => {
        render(<App />);
        post({ type: 'nugetData', payload: { installedPackages: [{ id: 'Serilog', currentVersion: '1.0.0', version: '1.0.0' }], projects: [project], searchResults: [], updatesAvailable: [], feedsPending: 2 } });
        expect(screen.getAllByText('Serilog').length).toBeGreaterThan(0);
        expect(screen.getByText('Loading details...')).toBeTruthy();
        fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
        expect(screen.getByText('Checking 2 package sources...')).toBeTruthy();
        expect(screen.queryByText('No updates available')).toBeNull();

        post({ type: 'nugetData', payload: { installedPackages: [{ ...pkg('Serilog', 'Logging'), version: '1.0.0', sourceName: 'nuget.org' }], projects: [project], searchResults: [], updatesAvailable: [] } });
        expect(screen.getByText('No updates available')).toBeTruthy();
        fireEvent.click(screen.getByRole('tab', { name: 'Installed' }));
        expect(screen.queryByText('Loading details...')).toBeNull();
    });

    it('while an update runs the manager offers Cancel, which asks the host to stop it; Cancel goes when the update ends (#198)', () => {
        render(<App />);
        const outdated = { id: 'Serilog', currentVersion: '1.0.0', version: '1.0.0', versions: ['2.0.0', '1.0.0'], projects: [project] };
        post({ type: 'nugetData', payload: { installedPackages: [outdated], projects: [project], searchResults: [], updatesAvailable: [outdated] } });
        fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
        expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
        fireEvent.click(screen.getByText('Select all'));
        fireEvent.click(screen.getByText('Update Selected (1)'));

        mockSent.length = 0;
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(mockSent).toEqual([{ type: 'cancelOperation' }]);

        post({ type: 'bulkUpdateComplete', payload: { success: false } });
        expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    });

    it('asks for the icon of a row waiting for its details only once they came (no lookup of every package at once, #199)', () => {
        render(<App />);
        mockSent.length = 0;
        post({ type: 'nugetData', payload: { installedPackages: [{ id: 'Serilog', currentVersion: '1.0.0', version: '1.0.0' }], projects: [project], searchResults: [], updatesAvailable: [], feedsPending: 1 } });
        expect(mockSent.some(message => message.type === 'getPackageIcon')).toBe(false);

        post({ type: 'nugetData', payload: { installedPackages: [{ ...pkg('Serilog', 'Logging'), version: '1.0.0', sourceName: 'nuget.org' }], projects: [project], searchResults: [], updatesAvailable: [] } });
        expect(mockSent.find(message => message.type === 'getPackageIcon')?.payload).toMatchObject({ packageId: 'Serilog' });
    });

    it('a selected row waiting for the feeds asks for its own details once, and shows them when they come (#224)', () => {
        render(<App />);
        mockSent.length = 0;
        post({ type: 'nugetData', payload: { installedPackages: [{ id: 'Serilog', currentVersion: '1.0.0', version: '1.0.0', projects: [project] }], projects: [project], searchResults: [], updatesAvailable: [], feedsPending: 1 } });
        // Installed selects its first row
        expect(mockSent.filter(message => message.type === 'getPackageDetails')).toEqual([{ type: 'getPackageDetails', payload: { packageId: 'Serilog' } }]);

        post({ type: 'packageDetails', payload: { packageId: 'Serilog', details: { description: 'Simple .NET logging', authors: ['Serilog Contributors'], sourceName: 'nuget.org', versions: ['4.0.0', '1.0.0'] } } });
        expect(screen.queryByText('Loading details...')).toBeNull();
        expect(screen.getAllByText(/Simple \.NET logging/).length).toBeGreaterThan(0);
        expect(mockSent.filter(message => message.type === 'getPackageDetails')).toHaveLength(1);
    });

    it('one package source: the singular', () => {
        render(<App />);
        post({ type: 'nugetData', payload: { installedPackages: [], projects: [project], searchResults: [], updatesAvailable: [], feedsPending: 1 } });
        fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
        expect(screen.getByText('Checking 1 package source...')).toBeTruthy();
    });

    it('Updates shows its loading state while the lists are read again after Refresh, also with a filter (#223)', () => {
        const { container } = render(<App />);
        const loadingBar = () => container.querySelector('[style*="loading-progress"]');
        const nunit = { ...pkg('NUnit'), version: '3.0.0', versions: ['4.0.0', '3.0.0'], projects: [project] };
        post({ type: 'nugetData', payload: { installedPackages: [], projects: [project], searchResults: [], updatesAvailable: [] } });
        fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
        fireEvent.change(screen.getAllByPlaceholderText('Filter packages with updates...')[0], { target: { value: 'NUnit' } });
        expect(screen.getByText('No updates available')).toBeTruthy();
        expect(loadingBar()).toBeNull();

        // Refresh: until the lists come (a feed can take 30 s), not "No updates available" but the loading state
        fireEvent.click(screen.getAllByRole('button').find(candidate => candidate.parentElement?.getAttribute('title') === 'Refresh')!);
        expect(screen.queryByText('No updates available')).toBeNull();
        expect(screen.getByText('Checking for updates...')).toBeTruthy();
        expect(loadingBar()).not.toBeNull();

        // the lists of the project files: the sources are still asked, the bar stays
        post({ type: 'nugetData', payload: { installedPackages: [], projects: [project], searchResults: [], updatesAvailable: [], feedsPending: 2 } });
        expect(screen.getByText('Checking 2 package sources...')).toBeTruthy();
        expect(loadingBar()).not.toBeNull();

        post({ type: 'nugetData', payload: { installedPackages: [], projects: [project], searchResults: [], updatesAvailable: [nunit] } });
        expect(screen.getAllByText('NUnit').length).toBeGreaterThan(0);
        expect(loadingBar()).toBeNull();
    });

    it('says it is loading until the first data comes, not "No packages installed" or "No updates available"', () => {
        render(<App />);
        expect(screen.getByText('Loading installed packages...')).toBeTruthy();
        expect(screen.queryByText('No packages installed')).toBeNull();
        fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
        expect(screen.getByText('Checking for updates...')).toBeTruthy();
        expect(screen.queryByText('No updates available')).toBeNull();

        post({ type: 'nugetData', payload: { installedPackages: [], projects: [project], searchResults: [], updatesAvailable: [] } });
        expect(screen.getByText('No updates available')).toBeTruthy();
        fireEvent.click(screen.getByRole('tab', { name: 'Installed' }));
        expect(screen.getByText('No packages installed')).toBeTruthy();
    });

    it('data that comes while Updates is open does not show the details of an installed package that has no update', () => {
        render(<App />);
        fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
        const update = { ...pkg('Feed.Metadata'), versions: ['16.0.0', '15.2.0'], currentVersion: '15.2.0' };

        post({ type: 'nugetData', payload: { installedPackages: [pkg('Feed.FourPart'), update], projects: [project], searchResults: [], updatesAvailable: [update] } });

        expect(screen.queryByText('Feed.FourPart')).toBeNull();
        expect(screen.getByText('Select a package to view details')).toBeTruthy();
    });

    it('the first installed package is selected when the data comes with Installed open', () => {
        const { container } = render(<App />);
        post({ type: 'nugetData', payload: { installedPackages: [pkg('Serilog')], projects: [project], searchResults: [] } });
        expect(container.querySelector('h2')?.textContent).toBe('Serilog');
    });

    it('keeps the Browse results when the host sends a refresh without any', () => {
        openBrowse();
        post({ type: 'searchResults', payload: { searchResults: [pkg('Serilog'), pkg('Serilog.Sinks.Console')] } });
        expect(screen.getByText(/^Browse \(2\)/)).toBeTruthy();

        // what the host sends after an install or when a project file changed
        post({ type: 'nugetData', payload: { installedPackages: [pkg('Serilog')], projects: [project], searchResults: [] } });

        expect(screen.getByText(/^Browse \(2\)/)).toBeTruthy();
    });

    it('a late answer to an older search does not replace the results of the newer one', () => {
        openBrowse();
        const search = (term: string) => {
            fireEvent.change(screen.getByTestId('tf'), { target: { value: term } });
            fireEvent.keyDown(screen.getByTestId('tf'), { key: 'Enter' });
            return mockSent.filter(message => message.type === 'searchPackages').pop();
        };
        const first = search('serilog');
        const second = search('newtonsoft');
        expect(second.payload.requestId).not.toBe(first.payload.requestId);

        post({ type: 'searchResults', payload: { searchResults: [pkg('Newtonsoft.Json')], requestId: second.payload.requestId } });
        post({ type: 'searchResults', payload: { searchResults: [pkg('Serilog'), pkg('Serilog.Sinks.Console')], requestId: first.payload.requestId } });

        expect(screen.getByText(/^Browse \(1\)/)).toBeTruthy();
        expect(screen.queryByText('Serilog.Sinks.Console')).toBeNull();
    });

    it('Arrow keys in Browse walk the rows that are shown, whatever the search box says now', () => {
        const { container } = openBrowse();
        fireEvent.change(screen.getByTestId('tf'), { target: { value: 'json' } });
        post({ type: 'searchResults', payload: { searchResults: [pkg('Newtonsoft.Json'), pkg('Jil', 'fast serializer'), pkg('System.Text.Json')] } });
        const list = container.querySelector('[tabindex="0"]')!;

        fireEvent.keyDown(list, { key: 'ArrowDown' });
        fireEvent.keyDown(list, { key: 'ArrowDown' });

        const highlighted = [...list.querySelectorAll('div[style*="cursor: pointer"]')]
            .find(row => (row as HTMLElement).style.background.includes('activeSelection'));
        expect(highlighted?.querySelector('span')?.textContent).toBe('Jil');
        expect(container.querySelector('h2')?.textContent).toBe('Jil');
    });

    it('the package list is one Tab stop (#202): Home/End and Page keys move the selection; in Updates its checkboxes are not stops and Space ticks the selected package', () => {
        const { container } = render(<App />);
        const updates = ['A.One', 'B.Two', 'C.Three'].map(id => ({ ...pkg(id), versions: ['2.0.0', '1.0.0'], currentVersion: '1.0.0' }));
        post({ type: 'nugetData', payload: { installedPackages: updates, projects: [project], searchResults: [], updatesAvailable: updates } });
        fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
        const list = container.querySelector('[role=group][tabindex="0"]') as HTMLElement;
        const rowBoxes = [...list.querySelectorAll<HTMLInputElement>('[role=option] input[type=checkbox]')];
        expect(rowBoxes).toHaveLength(3);
        expect(rowBoxes.every(box => box.tabIndex === -1)).toBe(true);

        fireEvent.keyDown(list, { key: 'End' });
        expect(container.querySelector('h2')?.textContent).toBe('C.Three');
        fireEvent.keyDown(list, { key: 'Home' });
        expect(container.querySelector('h2')?.textContent).toBe('A.One');
        fireEvent.keyDown(list, { key: 'PageDown' });
        expect(container.querySelector('h2')?.textContent).toBe('C.Three');
        fireEvent.keyDown(list, { key: 'ArrowUp' });
        expect(container.querySelector('h2')?.textContent).toBe('B.Two');

        const box = () => list.querySelectorAll<HTMLInputElement>('[role=option] input[type=checkbox]')[1];
        const before = box().checked;
        fireEvent.keyDown(list, { key: ' ' });
        expect(box().checked).toBe(!before);
        fireEvent.keyDown(list, { key: ' ' });
        expect(box().checked).toBe(before);
    });

    it('an error from the host ends the loading state and is shown', () => {
        openBrowse();
        fireEvent.change(screen.getByTestId('tf'), { target: { value: 'x' } });
        fireEvent.keyDown(screen.getByTestId('tf'), { key: 'Enter' });

        post({ type: 'error', payload: { message: 'boom' } });

        expect(screen.getByRole('alert').textContent).toContain('boom');
        const search = screen.getAllByRole('button').find(button => !button.getAttribute('role') && button.textContent === '')! as HTMLButtonElement;
        expect(search.disabled).toBe(false);
    });

    it('a failed search says why, not just "No results found"', () => {
        openBrowse();
        fireEvent.change(screen.getByTestId('tf'), { target: { value: 'serilog' } });
        fireEvent.keyDown(screen.getByTestId('tf'), { key: 'Enter' });

        post({ type: 'searchResults', payload: { searchResults: [], error: 'getaddrinfo ENOTFOUND api.nuget.org' } });

        expect(screen.getByRole('alert').textContent).toContain('Search failed: getaddrinfo ENOTFOUND api.nuget.org');
    });

    it('the message goes away with Dismiss and with the next search', () => {
        openBrowse();
        post({ type: 'error', payload: { message: 'boom' } });
        fireEvent.click(screen.getByText('Dismiss'));
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

// #171: each update says its size (text, the colour only adds to it); Update Patch / Update Minor / Update All update what the list shows
describe('NuGet manager: updates by size', () => {
    const outdated = (id: string, versions: string[], currentVersion = '1.0.0') => ({ id, currentVersion, version: currentVersion, versions, projects: [project] });
    const updates = [
        outdated('Acme.Patch', ['1.0.0', '1.0.1']),
        outdated('Acme.Minor', ['1.0.0', '1.0.2', '1.2.0']),
        outdated('Acme.Major', ['1.0.0', '2.0.0']),
        outdated('Acme.Blocked', ['1.0.0', '1.0.1'], '[1.0.0]'),
    ];
    const openUpdates = () => {
        render(<App />);
        post({ type: 'nugetData', payload: { installedPackages: updates, projects: [project], searchResults: [], updatesAvailable: updates } });
        fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
        mockSent.length = 0;
    };
    const lastUpdate = () => mockSent.filter(message => message.type === 'bulkUpdatePackages').slice(-1)[0]?.payload;

    it('each row names the size of its update in words', () => {
        openUpdates();
        expect(screen.getByText('Patch')).toBeTruthy();
        expect(screen.getByText('Minor')).toBeTruthy();
        expect(screen.getByText('Major')).toBeTruthy();
        expect(screen.getByTitle('Major update: may have breaking changes')).toBeTruthy();
    });

    it('the buttons count the packages with an update of at most that size; a blocked package is not one of them', () => {
        openUpdates();
        expect(screen.getByText('Update Patch (2)')).toBeTruthy();
        expect(screen.getByText('Update Minor (2)')).toBeTruthy();
        expect(screen.getByText('Update All (3)')).toBeTruthy();
    });

    it('Update Patch sends the packages with a patch update and the size; Update All every package with an update, without one', () => {
        openUpdates();
        fireEvent.click(screen.getByText('Update Patch (2)'));
        expect(lastUpdate().size).toBe('patch');
        expect(lastUpdate().packages.map((p: { id: string }) => p.id)).toEqual(['Acme.Patch', 'Acme.Minor']);
        post({ type: 'bulkUpdateComplete', payload: { success: true } });

        fireEvent.click(screen.getByText('Update All (3)'));
        expect(lastUpdate().size).toBeUndefined();
        expect(lastUpdate().packages.map((p: { id: string }) => p.id)).toEqual(['Acme.Patch', 'Acme.Minor', 'Acme.Major']);
    });

    it('the buttons follow the filter', () => {
        openUpdates();
        fireEvent.change(screen.getByPlaceholderText('Filter packages with updates...'), { target: { value: 'Minor' } });
        fireEvent.click(screen.getByText('Update Minor (1)'));
        expect(lastUpdate().size).toBe('minor');
        expect(lastUpdate().packages.map((p: { id: string }) => p.id)).toEqual(['Acme.Minor']);
    });
});

describe('NuGet manager: refresh and package source', () => {
    const sent = mockSent;
    beforeEach(() => { sent.length = 0; });

    const open = () => {
        const view = render(<App />);
        post({ type: 'nugetData', payload: { installedPackages: [], projects: [project], searchResults: [], sources: [{ name: 'nuget.org' }, { name: 'birs' }] } });
        return view;
    };

    it('has a refresh button on every tab that asks the host to drop its caches and read again', () => {
        open();
        for (const tab of ['Browse', 'Installed', 'Updates', 'Consolidate']) {
            const button = screen.queryByRole('tab', { name: tab });
            if (!button) { continue; }
            fireEvent.click(button);
            sent.length = 0;
            fireEvent.click(screen.getAllByRole('button').find(candidate => candidate.parentElement?.getAttribute('title') === 'Refresh')!);
            expect(sent.some(message => message.type === 'refreshNuGet')).toBe(true);
        }
    });

    // check-ui-polish on Windows (run 51445313762): the Updates row was 715 px in a 678 px editor and ran out of it
    it('the row with the package source wraps on every tab, so a narrow editor or a long feed name does not overflow it', () => {
        render(<App />);
        // two projects: Consolidate is shown
        post({ type: 'nugetData', payload: { installedPackages: [], projects: [project, { ...project, name: 'Q', path: 'Q.csproj' }], searchResults: [], sources: [{ name: 'nuget.org' }, { name: 'birs' }] } });
        for (const tab of ['Browse', 'Installed', 'Updates', 'Consolidate']) {
            fireEvent.click(screen.getByRole('tab', { name: tab }));
            const select = screen.getByLabelText(tab === 'Browse' ? 'Package source' : 'Package source filter');
            const rows: HTMLElement[] = [];
            for (let el = select.parentElement; el && !el.style.borderBottom; el = el.parentElement) {
                if (el.tagName === 'DIV' && el.style.display === 'flex') rows.push(el);
            }
            expect(rows.length).toBeGreaterThan(0);
            for (const row of rows) expect([tab, row.style.flexWrap]).toEqual([tab, 'wrap']);
        }
    });

    it('Browse offers All and the enabled sources, and searches only the chosen one', () => {
        open();
        fireEvent.click(screen.getByRole('tab', { name: 'Browse' }));
        fireEvent.change(screen.getByTestId('tf'), { target: { value: 'serilog' } });

        fireEvent.click(screen.getByLabelText('Package source'));
        expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['All', 'nuget.org', 'birs']);
        sent.length = 0;
        fireEvent.click(screen.getByRole('option', { name: 'birs' }));

        expect(sent).toContainEqual({ type: 'searchPackages', payload: { query: 'serilog', source: 'birs', requestId: expect.any(Number) } });
    });

    describe('the package source filter of Updates and Consolidate', () => {
        const update = (id: string, sourceName: string) => ({ id, currentVersion: '1.0.0', versions: ['2.0.0', '1.0.0'], sourceName, projects: [{ name: 'P', path: 'P.csproj' }] });
        const openLists = () => {
            render(<App />);
            post({
                type: 'nugetData',
                payload: {
                    installedPackages: [], projects: [project, { ...project, name: 'Q', path: 'Q.csproj' }], searchResults: [], sources: [{ name: 'nuget.org' }, { name: 'birs' }],
                    updatesAvailable: [update('Serilog', 'nuget.org'), update('Acme.Logging', 'birs'), update('Acme.Core', 'birs')],
                    consolidatePackages: [update('Serilog', 'nuget.org'), update('Acme.Logging', 'birs')],
                },
            });
        };
        const choose = (name: string) => {
            fireEvent.click(screen.getByLabelText('Package source filter'));
            fireEvent.click(screen.getByRole('option', { name }));
        };

        it('lists only the packages of the chosen feed, and Select all and Update Selected follow what is shown', () => {
            openLists();
            fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
            expect(screen.getByText('Serilog')).toBeTruthy();
            sent.length = 0;

            choose('birs');
            expect(screen.queryByText('Serilog')).toBeNull();
            expect(screen.getByText('Acme.Logging')).toBeTruthy();
            fireEvent.click(screen.getByText('Select all'));
            fireEvent.click(screen.getByText('Update Selected (2)'));

            const update = sent.find(message => message.type === 'bulkUpdatePackages');
            expect(update.payload.packages.map((p: { id: string }) => p.id).sort()).toEqual(['Acme.Core', 'Acme.Logging']);
            // no new search or reload for a filter
            expect(sent.some(message => message.type === 'searchPackages' || message.type === 'getNuGetData')).toBe(false);
        });

        it('a package on two feeds shows under each of them, and once under All (#11)', () => {
            render(<App />);
            post({
                type: 'nugetData',
                payload: {
                    installedPackages: [], projects: [project], searchResults: [], sources: [{ name: 'nuget.org' }, { name: 'birs' }],
                    updatesAvailable: [{ ...update('Serilog', 'nuget.org'), sourceNames: ['nuget.org', 'birs'] }],
                    consolidatePackages: [],
                },
            });
            fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
            choose('birs');
            expect(screen.getAllByText('Serilog')).toHaveLength(1);
            choose('nuget.org');
            expect(screen.getAllByText('Serilog')).toHaveLength(1);
            choose('All');
            expect(screen.getAllByText('Serilog')).toHaveLength(1);
        });

        it('Installed has the dropdown too, as in Visual Studio: every package stays listed, the versions are the chosen feed\'s', () => {
            render(<App />);
            post({
                type: 'nugetData',
                payload: {
                    installedPackages: [
                        { ...pkg('Serilog'), versions: ['3.0.0', '1.0.0'], sourceName: 'nuget.org', sourceNames: ['nuget.org', 'birs'], sourceVersions: { 'nuget.org': ['3.0.0', '1.0.0'], birs: ['2.0.0', '1.0.0'] } },
                        { ...pkg('Acme.Core'), versions: ['5.0.0', '1.0.0'], sourceName: 'nuget.org', sourceNames: ['nuget.org'], sourceVersions: { 'nuget.org': ['5.0.0', '1.0.0'] } },
                    ],
                    projects: [project], searchResults: [], sources: [{ name: 'nuget.org' }, { name: 'birs' }],
                },
            });
            const shownVersion = (id: string) => screen.getAllByText(id).map(element => element.closest('[role=option]')).find(Boolean)!.textContent;
            expect(shownVersion('Serilog')).toContain('v3.0.0');

            choose('birs');
            expect(shownVersion('Serilog')).toContain('v2.0.0');
            expect(shownVersion('Acme.Core')).toContain('v1.0.0');
            expect(shownVersion('Acme.Core')).not.toContain('v5.0.0');

            // the same dropdown on Updates (one choice for the lists, as Visual Studio's one dropdown)
            fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
            expect((screen.getByLabelText('Package source filter') as HTMLElement).textContent).toContain('birs');
            fireEvent.click(screen.getByRole('tab', { name: 'Installed' }));
            choose('All');
            expect(shownVersion('Acme.Core')).toContain('v5.0.0');
        });

        it('a feed that answers after the list was read: its versions come with packageSourceVersions, no Refresh needed', () => {
            render(<App />);
            post({
                type: 'nugetData',
                payload: {
                    installedPackages: [{ ...pkg('Serilog'), versions: ['3.0.0', '1.0.0'], sourceName: 'nuget.org', sourceNames: ['nuget.org'], sourceVersions: { 'nuget.org': ['3.0.0', '1.0.0'] } }],
                    projects: [project], searchResults: [], sources: [{ name: 'nuget.org' }, { name: 'birs' }],
                },
            });
            const shownVersion = () => screen.getAllByText('Serilog').map(element => element.closest('[role=option]')).find(Boolean)!.textContent;
            choose('birs');
            expect(shownVersion()).not.toContain('v2.0.0');
            post({ type: 'packageSourceVersions', payload: { packages: [{ id: 'serilog', sourceNames: ['nuget.org', 'birs'], sourceVersions: { 'nuget.org': ['3.0.0', '1.0.0'], birs: ['2.0.0', '1.0.0'] } }] } });
            expect(shownVersion()).toContain('v2.0.0');
            // A list read before the late answer came, arriving after it, keeps the late feed
            post({
                type: 'nugetData',
                payload: {
                    installedPackages: [{ ...pkg('Serilog'), versions: ['3.0.0', '1.0.0'], sourceName: 'nuget.org', sourceNames: ['nuget.org'], sourceVersions: { 'nuget.org': ['3.0.0', '1.0.0'] } }],
                    projects: [project], searchResults: [], sources: [{ name: 'nuget.org' }, { name: 'birs' }],
                },
            });
            expect(shownVersion()).toContain('v2.0.0');
        });

        describe('Updates with a source chosen: the newest version of that feed, as Visual Studio', () => {
            const onTwo = (id: string, own: string[], other: string[]) => ({
                ...update(id, 'nuget.org'), versions: own, sourceNames: ['nuget.org', 'birs'], sourceVersions: { 'nuget.org': own, birs: other },
            });
            const openTwo = () => {
                render(<App />);
                post({
                    type: 'nugetData',
                    payload: {
                        installedPackages: [], projects: [project], searchResults: [], sources: [{ name: 'nuget.org' }, { name: 'birs' }],
                        updatesAvailable: [onTwo('Serilog', ['3.0.0', '1.0.0'], ['2.0.0', '1.0.0']), onTwo('Acme.Core', ['2.0.0', '1.0.0'], ['1.0.0'])],
                        consolidatePackages: [],
                    },
                });
                fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
            };
            const rowOf = (id: string) => screen.getAllByText(id).map(element => element.closest('[role=option]')).find(Boolean) as HTMLElement;

            it('shows the chosen feed\'s newest version, and leaves out a package that feed has no newer version of', () => {
                openTwo();
                expect(rowOf('Serilog').textContent).toContain('v1.0.0 → v3.0.0');
                choose('birs');
                expect(rowOf('Serilog').textContent).toContain('v1.0.0 → v2.0.0');
                expect(screen.queryByText('Acme.Core')).toBeNull();
                choose('All');
                expect(rowOf('Acme.Core').textContent).toContain('v1.0.0 → v2.0.0');
            });

            it('Update Selected takes the chosen feed\'s versions', () => {
                openTwo();
                choose('birs');
                fireEvent.click(screen.getByText('Select all'));
                sent.length = 0;
                fireEvent.click(screen.getByText('Update Selected (1)'));
                const request = sent.find(message => message.type === 'bulkUpdatePackages');
                expect(request.payload.packages.map((p: { id: string; versions: string[] }) => `${p.id} ${p.versions.join(',')}`)).toEqual(['Serilog 2.0.0,1.0.0']);
            });
        });

        describe('Block updates: an exact version blocks them, a range keeps them inside it, as in Visual Studio', () => {
            const ranged = (id: string, currentVersion: string) => ({ ...pkg(id), currentVersion, versions: ['4.0.0', '3.5.0', '3.0.0'] });
            const openRanged = () => {
                const view = render(<App />);
                post({
                    type: 'nugetData',
                    payload: {
                        installedPackages: [ranged('Pinned', '[3.0.0]'), ranged('Ranged', '[3.0.0,4.0.0)'), ranged('Free', '3.0.0')],
                        updatesAvailable: [ranged('Ranged', '[3.0.0,4.0.0)'), ranged('Free', '3.0.0')],
                        projects: [project], searchResults: [],
                    },
                });
                return view;
            };
            const rowOf = (id: string) => screen.getAllByText(id).map(element => element.closest('[role=option]')).find(Boolean) as HTMLElement;
            const contextOf = (id: string) => JSON.parse(rowOf(id).getAttribute('data-vscode-context')!);

            it('Installed and Updates rows carry the package and whether it is blocked, for the right-click menu', () => {
                openRanged();
                expect(contextOf('Pinned')).toEqual({ webviewSection: 'nugetPackage', nugetPackageId: 'Pinned', nugetUpdatesBlocked: true, preventDefaultContextMenuItems: true });
                expect(contextOf('Free').nugetUpdatesBlocked).toBe(false);
                expect(rowOf('Pinned').querySelector('.codicon-lock')).toBeTruthy();
                expect(rowOf('Free').querySelector('.codicon-lock')).toBeNull();
                fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
                expect(contextOf('Ranged').nugetUpdatesBlocked).toBe(false);
            });

            it('the details say why: blocked, or kept inside the range', () => {
                openRanged();
                fireEvent.click(rowOf('Pinned'));
                expect(screen.getByText(/Updates are blocked: the project writes the exact version \[3\.0\.0\]/)).toBeTruthy();
                fireEvent.click(rowOf('Ranged'));
                expect(screen.getByText(/Updates stay inside the version range \[3\.0\.0,4\.0\.0\)/)).toBeTruthy();
            });

            it('Updates shows the newest version inside the range', () => {
                openRanged();
                fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
                expect(rowOf('Ranged').textContent).toContain('v3.0.0 → v3.5.0');
                expect(rowOf('Free').textContent).toContain('v3.0.0 → v4.0.0');
            });
        });

        describe('selected is selected: a filter does not change what was ticked (#10)', () => {
            const rowBox = (id: string) => screen.getAllByText(id).map(element => element.closest('div[style*="cursor: pointer"]')).find(Boolean)!.querySelector('input[type="checkbox"]') as HTMLInputElement;
            const filter = (text: string) => fireEvent.change(screen.getByTestId('tf'), { target: { value: text } });

            it('Update Selected updates every ticked package, also one the text filter hides, and the button counts them', () => {
                openLists();
                fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
                fireEvent.click(rowBox('Serilog'));
                fireEvent.click(rowBox('Acme.Core'));
                filter('Serilog');
                expect(screen.queryByText('Acme.Core')).toBeNull();
                expect(screen.getByText('Update Selected (2)')).toBeTruthy();
                sent.length = 0;

                fireEvent.click(screen.getByText('Update Selected (2)'));

                const request = sent.find(message => message.type === 'bulkUpdatePackages');
                expect(request.payload.packages.map((p: { id: string }) => p.id).sort()).toEqual(['Acme.Core', 'Serilog']);
            });

            it('also a package the source filter hides, and the button is enabled when only hidden ones are ticked', () => {
                openLists();
                fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
                fireEvent.click(rowBox('Acme.Logging'));
                choose('nuget.org');
                expect(screen.queryAllByText('Acme.Logging').filter(element => element.closest('div[style*="cursor: pointer"]'))).toEqual([]);
                const button = screen.getByText('Update Selected (1)') as HTMLButtonElement;
                expect(button.disabled).toBe(false);
                sent.length = 0;

                fireEvent.click(button);

                expect(sent.find(message => message.type === 'bulkUpdatePackages').payload.packages.map((p: { id: string }) => p.id)).toEqual(['Acme.Logging']);
            });

            it('Select all ticks only what is shown and keeps the ticks of hidden rows', () => {
                openLists();
                fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
                fireEvent.click(rowBox('Serilog'));
                filter('Acme');
                fireEvent.click(screen.getByText('Select all'));
                filter('');
                expect(rowBox('Serilog').checked).toBe(true);
                expect(rowBox('Acme.Core').checked).toBe(true);
                expect(rowBox('Acme.Logging').checked).toBe(true);
                expect(screen.getByText('Update Selected (3)')).toBeTruthy();

                // unticking all of what is shown leaves the hidden tick
                filter('Acme');
                fireEvent.click(screen.getByText('Select all'));
                expect(screen.getByText('Update Selected (1)')).toBeTruthy();
            });

            it('a refresh from the host (a file changed, an evaluation ended) keeps the ticks of the packages still listed', () => {
                openLists();
                fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
                fireEvent.click(rowBox('Serilog'));
                fireEvent.click(rowBox('Acme.Core'));

                // Acme.Core is up to date now (updated elsewhere): its tick goes with it
                post({
                    type: 'nugetData',
                    payload: {
                        installedPackages: [], projects: [project, { ...project, name: 'Q', path: 'Q.csproj' }], searchResults: [], sources: [{ name: 'nuget.org' }, { name: 'birs' }],
                        updatesAvailable: [update('Serilog', 'nuget.org'), update('Acme.Logging', 'birs')],
                        consolidatePackages: [update('Serilog', 'nuget.org'), update('Acme.Logging', 'birs')],
                    },
                });

                expect(rowBox('Serilog').checked).toBe(true);
                expect(rowBox('Acme.Logging').checked).toBe(false);
                sent.length = 0;
                fireEvent.click(screen.getByText('Update Selected (1)'));
                expect(sent.find(message => message.type === 'bulkUpdatePackages').payload.packages.map((p: { id: string }) => p.id)).toEqual(['Serilog']);
            });

            it('and of the Consolidate list', () => {
                openLists();
                fireEvent.click(screen.getByRole('tab', { name: 'Consolidate' }));
                post({ type: 'consolidatePackages', payload: { consolidatePackages: [update('Serilog', 'nuget.org'), update('Acme.Logging', 'birs')] } });
                fireEvent.click(rowBox('Acme.Logging'));

                post({
                    type: 'nugetData',
                    payload: {
                        installedPackages: [], projects: [project, { ...project, name: 'Q', path: 'Q.csproj' }], searchResults: [], sources: [{ name: 'nuget.org' }, { name: 'birs' }],
                        updatesAvailable: [], consolidatePackages: [update('Serilog', 'nuget.org'), update('Acme.Logging', 'birs')],
                    },
                });

                expect(rowBox('Acme.Logging').checked).toBe(true);
                expect(screen.getByText('Consolidate (1)')).toBeTruthy();
            });

            it('and when the Consolidate list is read again (Refresh, or after a consolidation): a reload that answers late drops no tick', () => {
                openLists();
                fireEvent.click(screen.getByRole('tab', { name: 'Consolidate' }));
                post({ type: 'consolidatePackages', payload: { consolidatePackages: [update('Serilog', 'nuget.org'), update('Acme.Logging', 'birs')] } });
                fireEvent.click(rowBox('Acme.Logging'));

                post({ type: 'consolidatePackages', payload: { consolidatePackages: [update('Acme.Logging', 'birs')] } });

                expect(rowBox('Acme.Logging').checked).toBe(true);
                expect((screen.getByRole('button', { name: 'Consolidate (1)' }) as HTMLButtonElement).disabled).toBe(false);
            });

            it('the end of a consolidation unticks what it consolidated, not a package ticked while it ended (the list came before the end)', () => {
                openLists();
                fireEvent.click(screen.getByRole('tab', { name: 'Consolidate' }));
                post({ type: 'consolidatePackages', payload: { consolidatePackages: [update('Serilog', 'nuget.org'), update('Acme.Logging', 'birs')] } });
                fireEvent.click(rowBox('Serilog'));
                fireEvent.click(screen.getByRole('button', { name: 'Consolidate (1)' }));

                // The host sends the new list, then refreshes the other tabs, then says it is done: Acme.Logging is ticked meanwhile
                post({ type: 'consolidatePackages', payload: { consolidatePackages: [update('Serilog', 'nuget.org'), update('Acme.Logging', 'birs')] } });
                fireEvent.click(rowBox('Acme.Logging'));
                post({ type: 'bulkConsolidateComplete', payload: { success: true } });

                expect(rowBox('Serilog').checked).toBe(false);
                expect(rowBox('Acme.Logging').checked).toBe(true);
            });

            it('Consolidate keeps the ticks a filter hides, too', () => {
                openLists();
                fireEvent.click(screen.getByRole('tab', { name: 'Consolidate' }));
                post({ type: 'consolidatePackages', payload: { consolidatePackages: [update('Serilog', 'nuget.org'), update('Acme.Logging', 'birs')] } });
                fireEvent.click(rowBox('Serilog'));
                fireEvent.click(rowBox('Acme.Logging'));
                filter('Serilog');
                sent.length = 0;

                fireEvent.click(screen.getByText('Consolidate (2)'));

                const request = sent.find(message => message.type === 'bulkConsolidatePackages');
                expect(request.payload.packages.map((p: { id: string }) => p.id).sort()).toEqual(['Acme.Logging', 'Serilog']);
            });
        });

        it('All shows every package again; Consolidate has the filter too', () => {
            openLists();
            fireEvent.click(screen.getByRole('tab', { name: 'Consolidate' }));
            choose('nuget.org');
            expect(screen.queryByText('Acme.Logging')).toBeNull();
            expect(screen.getByText('Serilog')).toBeTruthy();
            choose('All');
            expect(screen.getByText('Acme.Logging')).toBeTruthy();
        });
    });

    it('All searches without a source', () => {
        open();
        fireEvent.click(screen.getByRole('tab', { name: 'Browse' }));
        fireEvent.change(screen.getByTestId('tf'), { target: { value: 'serilog' } });
        sent.length = 0;
        fireEvent.keyDown(screen.getByTestId('tf'), { key: 'Enter' });
        expect(sent).toContainEqual({ type: 'searchPackages', payload: { query: 'serilog', requestId: expect.any(Number) } });
    });

    it('a refresh searches again in Browse after a search', () => {
        open();
        fireEvent.click(screen.getByRole('tab', { name: 'Browse' }));
        fireEvent.change(screen.getByTestId('tf'), { target: { value: 'serilog' } });
        fireEvent.keyDown(screen.getByTestId('tf'), { key: 'Enter' });
        post({ type: 'searchResults', payload: { searchResults: [pkg('Serilog')] } });
        sent.length = 0;

        fireEvent.click(screen.getAllByRole('button').find(candidate => candidate.parentElement?.getAttribute('title') === 'Refresh')!);

        expect(sent.map(message => message.type)).toEqual(expect.arrayContaining(['refreshNuGet', 'searchPackages']));
    });

    describe('vulnerable and deprecated packages', () => {
        const installed = (id: string, version: string) => ({ ...pkg(id), currentVersion: version, version });
        const open = () => {
            vi.useFakeTimers();
            mockSent.length = 0;
            const view = render(<App />);
            post({ type: 'nugetData', payload: { installedPackages: [installed('Newtonsoft.Json', '12.0.1'), installed('Serilog', '4.0.0'), installed('WindowsAzure.Storage', '9.3.3')], projects: [project], searchResults: [] } });
            return view;
        };
        afterEach(() => { vi.useRealTimers(); });

        it('asks for a new advisory read after the complete lists; with those of the project files only for the last read (#199: both read the feeds; #211)', () => {
            vi.useFakeTimers();
            mockSent.length = 0;
            render(<App />);
            // reopened: the last lists (their request is cancelled by the lists of the project files that follow)
            post({ type: 'nugetData', payload: { installedPackages: [installed('Serilog', '4.0.0')], projects: [project], searchResults: [], stale: true } });
            post({ type: 'nugetData', payload: { installedPackages: [installed('Serilog', '4.0.0')], projects: [project], searchResults: [], feedsPending: 1 } });
            act(() => { vi.advanceTimersByTime(1000); });
            expect(mockSent.filter(m => m.type === 'getPackageAdvisories')).toEqual([{ type: 'getPackageAdvisories', payload: { lastReadOnly: true } }]);
            post({ type: 'nugetData', payload: { installedPackages: [installed('Serilog', '4.0.0')], projects: [project], searchResults: [] } });
            act(() => { vi.advanceTimersByTime(1000); });
            expect(mockSent.filter(m => m.type === 'getPackageAdvisories' && !m.payload?.lastReadOnly)).toHaveLength(1);
        });

        it('asks the host once for the advisories after the data, and labels the flagged packages', () => {
            open();
            expect(mockSent.filter(m => m.type === 'getPackageAdvisories')).toEqual([]);
            act(() => { vi.advanceTimersByTime(1000); });
            expect(mockSent.filter(m => m.type === 'getPackageAdvisories')).toHaveLength(1);

            post({ type: 'packageAdvisories', payload: { advisories: {
                'newtonsoft.json|12.0.1': { vulnerabilities: [{ severity: 'High', url: 'https://github.com/advisories/GHSA-5crp-9r3c-p9vr' }] },
                'windowsazure.storage|9.3.3': { deprecation: { reasons: ['Legacy'], alternative: { id: 'Azure.Storage.Common' } } },
            } } });

            expect(screen.getByText('vulnerable: high')).toBeTruthy();
            expect(screen.getByText('deprecated')).toBeTruthy();
            expect(screen.getAllByText(/^vulnerable|^deprecated$/)).toHaveLength(2);
        });

        it('the Vulnerable and Deprecated checkboxes narrow the Installed list', () => {
            const { container } = open();
            post({ type: 'packageAdvisories', payload: { advisories: {
                'newtonsoft.json|12.0.1': { vulnerabilities: [{ severity: 'High', url: 'https://github.com/advisories/x' }] },
                'windowsazure.storage|9.3.3': { deprecation: { reasons: ['Legacy'] } },
            } } });
            const names = () => [...container.querySelectorAll('div[style*="cursor: pointer"] span')].map(span => span.textContent).filter(text => ['Newtonsoft.Json', 'Serilog', 'WindowsAzure.Storage'].includes(text ?? ''));
            expect(names()).toEqual(['Newtonsoft.Json', 'Serilog', 'WindowsAzure.Storage']);

            fireEvent.click(screen.getByText('Vulnerable'));
            expect(names()).toEqual(['Newtonsoft.Json']);
            fireEvent.click(screen.getByText('Deprecated'));
            expect(names()).toEqual(['Newtonsoft.Json', 'WindowsAzure.Storage']);
        });

        it('the Vulnerable checkbox lists the transitive packages that are vulnerable too, and opens that section', () => {
            vi.useFakeTimers();
            const { container } = render(<App />);
            post({ type: 'nugetData', payload: {
                installedPackages: [installed('Serilog', '4.0.0')],
                transitivePackages: [{ ...installed('System.Text.Json', '8.0.0'), transitiveReferencedBy: ['Serilog'] }, { ...installed('Newtonsoft.Json', '12.0.1'), transitiveReferencedBy: ['Serilog'] }],
                projects: [project], searchResults: [],
            } });
            post({ type: 'packageAdvisories', payload: { advisories: { 'newtonsoft.json|12.0.1': { vulnerabilities: [{ severity: 'High', url: 'https://github.com/advisories/x' }] } } } });
            const shown = () => [...container.querySelectorAll('div[style*="cursor: pointer"] span')].map(span => span.textContent).filter(text => ['Serilog', 'System.Text.Json', 'Newtonsoft.Json'].includes(text ?? ''));
            // collapsed to start with, as in Visual Studio
            expect(shown()).toEqual(['Serilog']);

            fireEvent.click(screen.getByText('Vulnerable'));

            // only the vulnerable one, from the transitive section, which is open now
            expect(shown()).toEqual(['Newtonsoft.Json']);
            fireEvent.click(screen.getByText('Vulnerable'));
            expect(shown()).toEqual(['Serilog']);
        });

        it('a package used in two versions is flagged when the older one is vulnerable, though the list shows the newest', () => {
            vi.useFakeTimers();
            const { container } = render(<App />);
            post({ type: 'nugetData', payload: {
                installedPackages: [{ ...installed('Serilog', '4.0.0'), versionsInUse: ['4.0.0'] }],
                transitivePackages: [{ ...installed('System.Security.Cryptography.Pkcs', '10.0.14'), versionsInUse: ['10.0.14', '9.0.11'], transitiveReferencedBy: ['Serilog'] }],
                projects: [project], searchResults: [],
            } });
            post({ type: 'packageAdvisories', payload: { advisories: { 'system.security.cryptography.pkcs|9.0.11': { vulnerabilities: [{ severity: 'High', url: 'https://github.com/advisories/x' }] } } } });

            fireEvent.click(screen.getByText('Vulnerable'));
            fireEvent.click(screen.getByText('System.Security.Cryptography.Pkcs'));

            expect(screen.getAllByText('vulnerable: high').length).toBeGreaterThan(0);
            expect(container.textContent).toContain('Version 9.0.11 in use has known vulnerabilities');
        });

        it('the details of a transitive package do not list who references it, the project list says how', () => {
            vi.useFakeTimers();
            const { container } = render(<App />);
            post({ type: 'nugetData', payload: {
                installedPackages: [installed('Serilog', '4.0.0')],
                transitivePackages: [{ ...installed('System.Text.Json', '8.0.0'), transitiveReferencedBy: ['Acme.Core (project) (Acme.AspNetCore.Hosting)', 'Serilog (Acme.EfCore)'], projects: [project], projectVersions: { 'P.csproj': ['8.0.0'] } }],
                projects: [project], searchResults: [],
            } });
            fireEvent.click(screen.getByText('Vulnerable'));
            fireEvent.click(screen.getByText('Vulnerable'));
            fireEvent.click(screen.getByText(/Transitive packages/));
            fireEvent.click(screen.getByText('System.Text.Json'));

            expect(container.textContent).toContain('Only referenced through other packages');
            expect(container.textContent).not.toContain('Transitively referenced by');
            expect(container.textContent).not.toContain('Acme.Core (project) (Acme.AspNetCore.Hosting)');
            expect(container.textContent).toContain('8.0.0 (transitive)');
        });

        it('the details of a vulnerable package link the advisory', () => {
            const { container } = open();
            post({ type: 'packageAdvisories', payload: { advisories: { 'newtonsoft.json|12.0.1': { vulnerabilities: [{ severity: 'High', url: 'https://github.com/advisories/GHSA-5crp-9r3c-p9vr' }] } } } });
            fireEvent.click(screen.getAllByText('Newtonsoft.Json')[0]);

            expect(container.textContent).toContain('This version has known vulnerabilities');
            expect(container.querySelector('a[href="https://github.com/advisories/GHSA-5crp-9r3c-p9vr"]')).not.toBeNull();
        });
    });

    describe('Package Source Mapping', () => {
        const open = (mapping: Record<string, string[]>) => {
            const view = render(<App />);
            post({ type: 'nugetData', payload: { installedPackages: [{ ...pkg('Company.Core'), version: '1.0.0' }, { ...pkg('Serilog'), version: '1.0.0' }, { ...pkg('Orphan.Lib'), version: '1.0.0' }], projects: [project], searchResults: [], sourceMapping: mapping } });
            return view;
        };

        it('names the sources the mapping lets provide the selected package', () => {
            const { container } = open({ 'nuget.org': ['Serilog*'], 'Company Feed': ['Company.*'] });
            fireEvent.click(screen.getAllByText('Company.Core')[0]);
            expect(container.textContent).toContain('Package source mapping: Company Feed');
            fireEvent.click(screen.getAllByText('Serilog')[0]);
            expect(container.textContent).toContain('Package source mapping: nuget.org');
        });

        it('warns when no source is mapped for the package', () => {
            const { container } = open({ 'nuget.org': ['Serilog*'] });
            fireEvent.click(screen.getAllByText('Orphan.Lib')[0]);
            expect(container.textContent).toContain('no source is mapped for this package');
        });

        it('says nothing without a mapping', () => {
            const { container } = open({});
            fireEvent.click(screen.getAllByText('Serilog')[0]);
            expect(container.textContent).not.toContain('Package source mapping');
        });

        // #92: visible in the list, without opening the details
        const rowOf = (id: string) => screen.getAllByText(id).map(element => element.closest('[role=option]')).find(Boolean) as HTMLElement;
        const unmappedMark = (id: string) => rowOf(id).querySelector('[data-unmapped]');

        it('marks an installed package no source is mapped for in the Installed list (restore fails with NU1100)', () => {
            open({ 'nuget.org': ['Serilog*'], 'Company Feed': ['Company.*'] });
            const mark = unmappedMark('Orphan.Lib');
            expect(mark?.textContent).toBe('no source');
            expect(mark?.getAttribute('title')).toContain('no source is mapped for this package');
            expect(unmappedMark('Serilog')).toBeNull();
            expect(unmappedMark('Company.Core')).toBeNull();
        });

        it('marks nothing without a mapping', () => {
            open({});
            expect(unmappedMark('Orphan.Lib')).toBeNull();
        });
    });
});

describe('NuGet manager: Sources tab', () => {
    const open = (manageSources: boolean) => {
        mockSent.length = 0;
        const view = render(<App />);
        post({ type: 'nugetData', payload: { installedPackages: [], projects: [project], searchResults: [], manageSources } });
        return view;
    };

    it('has no Sources tab without the setting', () => {
        open(false);
        expect(screen.queryByRole('tab', { name: 'Sources' })).toBeNull();
    });

    it('lists the sources when opened and sends the changes, and the Browse dropdown follows', () => {
        open(true);
        fireEvent.click(screen.getByRole('tab', { name: 'Sources' }));
        expect(mockSent.some(m => m.type === 'getSources')).toBe(true);

        post({ type: 'packageSources', payload: { sources: [
            { name: 'nuget.org', url: 'https://api.nuget.org/v3/index.json', enabled: true, file: '/home/u/.nuget/NuGet/NuGet.Config' },
            { name: 'Company Feed', url: 'https://pkgs.example.org/index.json', enabled: false, file: '/repo/nuget.config' },
        ] } });
        expect(screen.getByText('Company Feed')).toBeTruthy();
        expect(screen.getByText('repo/nuget.config')).toBeTruthy();

        const [, companyCheckbox] = screen.getAllByRole('checkbox');
        fireEvent.click(companyCheckbox);
        expect(mockSent).toContainEqual({ type: 'setSourceEnabled', payload: { name: 'Company Feed', enabled: true } });

        fireEvent.click(screen.getAllByText('Remove')[1]);
        expect(mockSent).toContainEqual({ type: 'removeSource', payload: { name: 'Company Feed' } });

        fireEvent.change(screen.getByPlaceholderText('Name'), { target: { value: 'Mirror' } });
        fireEvent.change(screen.getByPlaceholderText(/index.json or a folder/), { target: { value: 'https://mirror.example.org/index.json' } });
        fireEvent.click(screen.getByText('Add'));
        expect(mockSent).toContainEqual({ type: 'addSource', payload: { name: 'Mirror', url: 'https://mirror.example.org/index.json', location: 'user' } });
    });

    it('Browse... next to the address asks the host for a folder and puts the picked one in the address', () => {
        open(true);
        fireEvent.click(screen.getByRole('tab', { name: 'Sources' }));
        fireEvent.click(screen.getByText('Browse...'));
        expect(mockSent).toContainEqual({ type: 'pickSourceFolder' });
        post({ type: 'sourceFolderPicked', payload: { path: '/home/u/packages' } });
        expect((screen.getByPlaceholderText(/index.json or a folder/) as HTMLInputElement).value).toBe('/home/u/packages');
        fireEvent.change(screen.getByPlaceholderText('Name'), { target: { value: 'Local' } });
        fireEvent.click(screen.getByText('Add'));
        expect(mockSent).toContainEqual({ type: 'addSource', payload: { name: 'Local', url: '/home/u/packages', location: 'user' } });
    });

    it('shows what went wrong with a change', () => {
        open(true);
        fireEvent.click(screen.getByRole('tab', { name: 'Sources' }));
        post({ type: 'packageSources', payload: { sources: [], error: 'A source named Mirror exists' } });
        expect(screen.getByRole('alert').textContent).toContain('A source named Mirror exists');
    });
});

describe('NuGet manager: packages of a local folder source', () => {
    const icon = 'data:image/png;base64,iVBORw0KGgo=';
    const local = { ...pkg('Contoso.Core', 'Core helpers'), source: 'Local', iconUrl: icon, folderSource: true };

    it('shows the icon read from the package and asks the host for its README, not nuget.org for its icon', () => {
        mockSent.length = 0;
        const { container } = openBrowse();
        post({ type: 'searchResults', payload: { searchResults: [local] } });
        expect(container.querySelector('img[alt="Contoso.Core icon"]')?.getAttribute('src')).toBe(icon);
        expect(mockSent.some(m => m.type === 'getPackageIcon' && m.payload.packageId === 'Contoso.Core')).toBe(false);
        expect(mockSent).toContainEqual({ type: 'getPackageReadme', payload: { packageId: 'Contoso.Core', version: '1.0.0', source: 'Local' } });
    });

    it('asks the host for the icon and README of another feed\'s package from that feed (#200), and shows the icon it reads', () => {
        mockSent.length = 0;
        const { container } = openBrowse();
        post({ type: 'searchResults', payload: { searchResults: [{ ...pkg('Company.Core'), source: 'Company Feed', iconUrl: 'https://nuget.org.example/never.png' }] } });
        expect(mockSent).toContainEqual({ type: 'getPackageIcon', payload: { packageId: 'Company.Core', version: '1.0.0', source: 'Company Feed' } });
        expect(mockSent).toContainEqual({ type: 'getPackageReadme', payload: { packageId: 'Company.Core', version: '1.0.0', source: 'Company Feed' } });
        // Until the host answers, no icon: not the search result's address, never nuget.org's
        expect(container.querySelector('img[alt="Company.Core icon"]')).toBeNull();
        post({ type: 'packageIcon', payload: { packageId: 'Company.Core', version: '1.0.0', iconUri: 'data:image/png;base64,iVBORw0KGgo=' } });
        expect(container.querySelector('img[alt="Company.Core icon"]')?.getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgo=');
    });

    it('asks the host for an installed package\'s icon without a source: the host finds where it came from', () => {
        mockSent.length = 0;
        openBrowse();
        post({ type: 'searchResults', payload: { searchResults: [pkg('Company.Other')] } });
        expect(mockSent).toContainEqual({ type: 'getPackageIcon', payload: { packageId: 'Company.Other', version: '1.0.0' } });
    });
});
