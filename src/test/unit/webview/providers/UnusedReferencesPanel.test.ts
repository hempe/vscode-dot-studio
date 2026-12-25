// The Remove Unused References tab on the host: the rows it sends, Apply editing the project file, Cancel closing it
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Listener = (value: any) => any;

interface FakePanel {
    title: string;
    posted: any[];
    disposed: boolean;
    receive(request: unknown): Promise<void>;
}
const mockPanels: FakePanel[] = [];
const mockInfo = vi.fn();

vi.mock('vscode', () => ({
    window: {
        createWebviewPanel: (_type: string, title: string) => {
            const received: Listener[] = [];
            const disposed: Listener[] = [];
            const panel = {
                title,
                posted: [] as any[],
                disposed: false,
                reveal: vi.fn(),
                webview: {
                    html: '',
                    postMessage: async (message: unknown) => { panel.posted.push(message); return true; },
                    onDidReceiveMessage: (listener: Listener) => { received.push(listener); return { dispose: () => undefined }; },
                },
                onDidDispose: (listener: Listener) => { disposed.push(listener); return { dispose: () => undefined }; },
                receive: async (request: unknown) => { await Promise.all(received.map(listener => listener(request))); },
                dispose: () => { panel.disposed = true; disposed.forEach(listener => listener(undefined)); },
            };
            mockPanels.push(panel);
            return panel;
        },
        showInformationMessage: (...args: unknown[]) => mockInfo(...args),
    },
    ViewColumn: { Active: -1 },
    Uri: { joinPath: () => ({}) },
}), { virtual: true });
vi.mock('../../../../webview/providers/views/PanelWebview', () => ({ PanelWebview: { getHtmlForWebview: () => '' } }));

import { UnusedReferencesPanel } from '../../../../webview/providers/UnusedReferencesPanel';
import { UnusedReferenceRow, UnusedReferencesMessage, UnusedReferencesRequest } from '../../../../types/unusedReferences';
import { contractTest } from '../../helpers/contractTest';

const ctx = { extensionUri: {} } as never;

const PROJECT = `<Project Sdk="Microsoft.NET.Sdk">

  <ItemGroup>
    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />
    <PackageReference Include="Humanizer.Core" Version="2.14.1" />
  </ItemGroup>

  <ItemGroup>
    <ProjectReference Include="../Lib/Lib.csproj" />
  </ItemGroup>

</Project>
`;

let folder: string;
let projectPath: string;
beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'unused-refs-'));
    projectPath = path.join(folder, 'App', 'App.csproj');
    fs.mkdirSync(path.dirname(projectPath));
    fs.writeFileSync(projectPath, PROJECT);
    mockPanels.length = 0;
    mockInfo.mockClear();
});
afterEach(() => { fs.rmSync(folder, { recursive: true, force: true }); });

const rows = (): UnusedReferenceRow[] => [
    { id: 'package:Humanizer.Core', name: 'Humanizer.Core', kind: 'package', action: 'remove' },
    { id: `project:${path.join(folder, 'Lib', 'Lib.csproj')}`, name: 'Lib', kind: 'project', action: 'remove' },
];

describe('UnusedReferencesPanel', () => {
    it('sends the project and its rows when the page is ready', async () => {
        UnusedReferencesPanel.show(ctx, projectPath, rows());
        const panel = mockPanels[0];
        await panel.receive({ type: 'ready' });

        expect(panel.title).toBe('Remove Unused References: App');
        expect(panel.posted).toEqual([{ type: 'state', state: { projectName: 'App', rows: rows() } } satisfies UnusedReferencesMessage]);
    });

    it('Apply removes the chosen references from the project file, says how many, and closes the tab', async () => {
        UnusedReferencesPanel.show(ctx, projectPath, rows());
        const panel = mockPanels[0];
        await panel.receive({ type: 'apply', remove: rows().map(row => row.id) });

        expect(fs.readFileSync(projectPath, 'utf8')).toBe(`<Project Sdk="Microsoft.NET.Sdk">

  <ItemGroup>
    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />
  </ItemGroup>

</Project>
`);
        expect(mockInfo).toHaveBeenCalledWith('Removed 2 references from App.');
        expect(panel.disposed).toBe(true);
    });

    it('Apply ignores ids that are not rows of the dialog (a used reference stays)', async () => {
        UnusedReferencesPanel.show(ctx, projectPath, rows());
        await mockPanels[0].receive({ type: 'apply', remove: ['package:Newtonsoft.Json', 'package:Humanizer.Core'] });

        expect(fs.readFileSync(projectPath, 'utf8')).toContain('Newtonsoft.Json');
        expect(fs.readFileSync(projectPath, 'utf8')).not.toContain('Humanizer.Core');
        expect(mockInfo).toHaveBeenCalledWith('Removed 1 reference from App.');
    });

    it('Cancel and Apply with everything kept close the tab and leave the file alone', async () => {
        UnusedReferencesPanel.show(ctx, projectPath, rows());
        await mockPanels[0].receive({ type: 'cancel' });
        UnusedReferencesPanel.show(ctx, projectPath, rows());
        await mockPanels[1].receive({ type: 'apply', remove: [] });

        expect(mockPanels.map(panel => panel.disposed)).toEqual([true, true]);
        expect(fs.readFileSync(projectPath, 'utf8')).toBe(PROJECT);
        expect(mockInfo).not.toHaveBeenCalled();
    });

    it('a new analysis of the same project replaces the open dialog', () => {
        UnusedReferencesPanel.show(ctx, projectPath, rows());
        UnusedReferencesPanel.show(ctx, projectPath, rows().slice(0, 1));

        expect(mockPanels.map(panel => panel.disposed)).toEqual([true, false]);
    });

    contractTest<UnusedReferencesRequest, FakePanel>({
        contract: {
            ready: { message: { type: 'ready' }, reached: (panel: FakePanel) => panel.posted.some(message => message.type === 'state') },
            apply: { message: { type: 'apply', remove: [] }, reached: (panel: FakePanel) => panel.disposed },
            cancel: { message: { type: 'cancel' }, reached: (panel: FakePanel) => panel.disposed },
        },
        open: async () => {
            UnusedReferencesPanel.show(ctx, projectPath, rows());
            const panel = mockPanels[mockPanels.length - 1];
            return { receiver: panel, send: message => panel.receive(message), posted: () => panel.posted };
        },
        foreign: { type: 'getSolutionData' },
        unknown: /Unknown message type/,
    });
});
