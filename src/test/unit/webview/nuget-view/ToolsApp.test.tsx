// Manage .NET Tools: the NuGet manager's lists and details for the repository's and the global tools
import { beforeEach, describe, expect, it, vi } from "vitest";

import { act, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('vscrui', () => {
    const React = require('react');
    return {
        Checkbox: (p: any) => React.createElement('input', { type: 'checkbox', checked: !!p.checked, disabled: p.disabled, onChange: (e: any) => p.onChange?.(e.target.checked) }),
        Dropdown: () => null,
        Icon: () => null,
        TextField: (p: any) => React.createElement('input', { 'data-testid': 'tf', value: p.value, placeholder: p.placeholder, disabled: p.disabled, onChange: (e: any) => p.onChange?.(e.target.value), onKeyDown: p.onKeyDown }),
        Button: (p: any) => React.createElement('button', { onClick: p.onClick, disabled: p.disabled, 'aria-label': p['aria-label'] }, p.children),
        Panels: (p: any) => React.createElement('div', null,
            p.tabs.map((t: any) => React.createElement('button', { key: t.id, role: 'tab', onClick: () => p.onTabChange(t.id) }, t.label)),
            p.views.find((v: any) => v.id === p.activeTab)?.content),
    };
});
(Element.prototype as any).scrollIntoView = () => { };

const mockSent: any[] = [];
vi.mock('../../../../webview/nuget-view/toolsHost', () => ({ sendToolsRequest: (message: unknown) => { mockSent.push(message); } }));

import { ToolsApp } from '../../../../webview/nuget-view/ToolsApp';
import { dotnetToolsRequests, DotnetToolsMessage } from '../../../../types/dotnetTools';
import { pageContract, requestContract } from '../../helpers/contractTest';

const post = (data: any) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });
const efLocal = { id: 'dotnet-ef', currentVersion: '8.0.0', scope: 'local', restored: false, commands: ['dotnet-ef'], manifest: '/repo/dotnet-tools.json', versions: ['10.0.1', '9.0.0', '8.0.0'], description: 'EF Core tools' };
const csharpierGlobal = { id: 'csharpier', currentVersion: '1.0.0', scope: 'global', restored: true, commands: ['csharpier'], versions: ['1.0.0'] };
const state = (overrides: any = {}) => ({ repository: '/repo', manifests: ['/repo/dotnet-tools.json'], installed: [efLocal, csharpierGlobal], sources: ['nuget.org'], complete: true, ...overrides });

beforeEach(() => { mockSent.length = 0; });

describe('Manage .NET Tools', () => {
    it('asks for its data and lists the installed tools, marked repository or global, with the manifest', () => {
        render(<ToolsApp />);
        expect(mockSent).toContainEqual({ type: 'ready' });
        post({ type: 'state', state: state() });
        expect(screen.getByText('dotnet-ef')).toBeInTheDocument();
        expect(screen.getByText('Repository (tool manifest), not restored')).toBeInTheDocument();
        expect(screen.getByText('Global (for me only)')).toBeInTheDocument();
        expect(screen.getByText(/\/repo\/dotnet-tools\.json/)).toBeInTheDocument();
    });

    it('offers dotnet tool restore when a tool of the manifest is not restored', () => {
        render(<ToolsApp />);
        post({ type: 'state', state: state() });
        fireEvent.click(screen.getByRole('button', { name: 'Restore Tools' }));
        expect(mockSent).toContainEqual({ type: 'restore' });
    });

    it('Installed has a section for the repository\'s tools and one for the global ones, as the NuGet manager has Top-level and Transitive', () => {
        render(<ToolsApp />);
        post({ type: 'state', state: state() });
        expect(screen.getByText('Repository tools (tool manifest) (1)')).toBeInTheDocument();
        expect(screen.getByText('Global tools (for me only) (1)')).toBeInTheDocument();
        // the keyboard walks both sections: down from the repository's tool reaches the global one
        const row = screen.getByText('dotnet-ef');
        fireEvent.click(row);
        fireEvent.keyDown(row.closest('[tabindex]')!, { key: 'ArrowDown' });
        expect(screen.getByRole('heading', { name: 'csharpier' })).toBeInTheDocument();
    });

    it('without a manifest: the repository has no tools yet (and where a manifest would go), the global ones are listed apart', () => {
        render(<ToolsApp />);
        post({ type: 'state', state: state({ manifests: [], installed: [csharpierGlobal] }) });
        expect(screen.getByText('This repository has no .NET tools yet (no tool manifest). Installing a tool for the repository creates the manifest in /repo.')).toBeInTheDocument();
        expect(screen.getByText('Repository tools (tool manifest) (0)')).toBeInTheDocument();
        expect(screen.getByText('Global tools (for me only) (1)')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Restore Tools' })).toBeNull();
    });

    it('shows the commands of an installed tool and uninstalls it from its scope', () => {
        render(<ToolsApp />);
        post({ type: 'state', state: state() });
        fireEvent.click(screen.getByText('dotnet-ef'));
        expect(screen.getByText('dotnet ef')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Uninstall' }));
        expect(mockSent).toContainEqual({ type: 'uninstall', id: 'dotnet-ef', scope: 'local' });
    });

    it('Updates lists the tools with a newer version and updates one to the newest', () => {
        render(<ToolsApp />);
        post({ type: 'state', state: state() });
        fireEvent.click(screen.getByRole('tab', { name: 'Updates' }));
        expect(screen.queryByText('csharpier')).toBeNull();
        fireEvent.click(screen.getByText('dotnet-ef'));
        fireEvent.click(screen.getByRole('button', { name: 'Update' }));
        expect(mockSent).toContainEqual({ type: 'update', id: 'dotnet-ef', scope: 'local', version: '10.0.1', from: '8.0.0' });
    });

    it('Browse searches tools at once (the most downloaded) and on Enter; installs for the repository or globally', () => {
        render(<ToolsApp />);
        post({ type: 'state', state: state({ installed: [] }) });
        fireEvent.click(screen.getByRole('tab', { name: 'Browse' }));
        const first = mockSent.find(message => message.type === 'search');
        expect(first).toMatchObject({ query: '', source: '' });

        const search = screen.getByPlaceholderText('Search for .NET tools...');
        fireEvent.change(search, { target: { value: 'csharpier' } });
        fireEvent.keyDown(search, { key: 'Enter' });
        const last = mockSent.filter(message => message.type === 'search').pop();
        expect(last).toMatchObject({ query: 'csharpier' });

        post({ type: 'searchResults', requestId: last.requestId, results: [{ id: 'csharpier', currentVersion: '1.4.3', versions: ['1.4.3', '1.0.0'], source: 'nuget.org', description: 'formatter' }] });
        fireEvent.click(screen.getByText('csharpier'));
        // The commands of a tool that is not installed come from its package
        expect(mockSent).toContainEqual({ type: 'commands', id: 'csharpier', version: '1.4.3', source: 'nuget.org' });
        post({ type: 'commands', id: 'csharpier', version: '1.4.3', commands: ['csharpier'] });
        expect(screen.getByText('dotnet csharpier')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Install' }));
        expect(mockSent).toContainEqual({ type: 'install', id: 'csharpier', version: '1.4.3', scope: 'local' });

        fireEvent.click(within(screen.getByRole('radiogroup')).getByLabelText('Global (for me only)'));
        // A global command is typed without dotnet
        expect(screen.queryByText('dotnet csharpier')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Install' }));
        expect(mockSent).toContainEqual({ type: 'install', id: 'csharpier', version: '1.4.3', scope: 'global' });
    });

    it('drops the answer of an older search', () => {
        render(<ToolsApp />);
        post({ type: 'state', state: state({ installed: [] }) });
        fireEvent.click(screen.getByRole('tab', { name: 'Browse' }));
        const search = screen.getByPlaceholderText('Search for .NET tools...');
        fireEvent.change(search, { target: { value: 'ef' } });
        fireEvent.keyDown(search, { key: 'Enter' });
        const [older, newer] = mockSent.filter(message => message.type === 'search');
        post({ type: 'searchResults', requestId: newer.requestId, results: [{ id: 'dotnet-ef', currentVersion: '10.0.1' }] });
        post({ type: 'searchResults', requestId: older.requestId, results: [{ id: 'popular-tool', currentVersion: '1.0.0' }] });
        expect(screen.queryByText('popular-tool')).toBeNull();
        expect(screen.getByText('dotnet-ef')).toBeInTheDocument();
    });

    it('shows what failed', () => {
        render(<ToolsApp />);
        post({ type: 'error', message: 'dotnet was not found' });
        expect(screen.getByRole('alert').textContent).toContain('dotnet was not found');
    });
});

describe('Manage .NET Tools: long descriptions and authors (#111)', () => {
    const longUrl = 'https://github.com/dotnet/dotnet/tree/d203efbcc95e6e682202de9bfe890a1bfd20a3f9';
    const longAuthor = 'Ã¤Ã¶Ã¼'.repeat(40);
    const openApi = { id: 'Microsoft.dotnet-openapi', currentVersion: '10.0.1', versions: ['10.0.1'], description: `Commit: ${longUrl}`, authors: [longAuthor] };

    it('keeps the list in its column: the tab, the view and both panels may shrink below their longest word (it pushed the details out of view)', () => {
        const { container } = render(<ToolsApp />);
        post({ type: 'state', state: state() });
        fireEvent.click(screen.getByRole('tab', { name: 'Browse' }));
        const search = mockSent.filter(m => m.type === 'search').pop();
        post({ type: 'searchResults', requestId: search.requestId, results: [openApi] });
        fireEvent.click(screen.getByText(openApi.id));

        // the panels' view (vscrui's flex item) and the tab's column shrink below their content's widest word
        expect(container.querySelector('style')!.textContent).toMatch(/\.vscrui-view:not\(\[hidden\]\) \{[^}]*min-width: 0/);
        const list = screen.getByRole('option').closest('[tabindex="0"]') as HTMLElement;
        const twoPanel = list.parentElement!;
        const details = twoPanel.children[1] as HTMLElement;
        expect(twoPanel.parentElement!.style.minWidth).toBe('0');
        expect(twoPanel.style.minWidth).toBe('0');
        expect(list.style.minWidth).toBe('0');
        expect(details.style.minWidth).toBe('0');
        // the author and the description wrap anywhere (no unbroken word sets the list's width)
        expect(within(list).getByText(`by ${longAuthor}`).style.overflowWrap).toBe('anywhere');
        expect(within(list).getByText(`Commit: ${longUrl}`).style.overflowWrap).toBe('anywhere');
    });
});

describe('the contract with DotnetToolsPanel', () => {
    requestContract(dotnetToolsRequests, {
        ready: { type: 'ready' },
        refresh: { type: 'refresh' },
        search: { type: 'search', query: 'ef', source: 'nuget.org', requestId: 1 },
        install: { type: 'install', id: 'dotnet-ef', version: '9.0.0', scope: 'local' },
        update: { type: 'update', id: 'dotnet-ef', scope: 'local', from: '8.0.0' },
        uninstall: { type: 'uninstall', id: 'csharpier', scope: 'global' },
        restore: { type: 'restore' },
        commands: { type: 'commands', id: 'dotnet-ef', version: '9.0.0', source: 'nuget.org' },
        openManifest: { type: 'openManifest', path: '/repo/dotnet-tools.json' },
    });
    pageContract<DotnetToolsMessage>({
        state: { type: 'state', state: state() },
        searchResults: { type: 'searchResults', requestId: 0, results: [efLocal as never] },
        commands: { type: 'commands', id: 'dotnet-ef', version: '9.0.0', commands: ['dotnet-ef'] },
        busy: { type: 'busy', busy: true },
        error: { type: 'error', message: 'The tool could not be installed.' },
    }, () => { render(<ToolsApp />); post({ type: 'state', state: state() }); });
});
