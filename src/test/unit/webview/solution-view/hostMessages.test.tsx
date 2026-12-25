// The Solution Explorer webview fed the messages the extension sends: every type of SolutionUiCmd shows in the view
import { act, render } from '@testing-library/react';
import { SolutionUiCmd } from '../../../../types/commands/ui';
import { NodeIdString } from '../../../../types/nodeId';
import { DiagnosticMarkers, ProjectNode } from '../../../../types';
import { IconThemePayload } from '../../../../types/iconTheme';

const posted: { type: string }[] = [];
(window as unknown as { acquireVsCodeApi: () => unknown }).acquireVsCodeApi = () => ({ postMessage: (message: { type: string }) => posted.push(message) });
(Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => undefined;

import { App } from '../../../../webview/solution-view/App';

const id = (name: string) => name as NodeIdString;
const projects: ProjectNode[] = [{
    type: 'solution', name: 'App', nodeId: id('solution'), expanded: true, hasChildren: true,
    children: [{
        type: 'project', name: 'Api', nodeId: id('project'), expanded: true, hasChildren: true,
        children: [{ type: 'file', name: 'Program.cs', nodeId: id('file') }],
    }],
}];
const theme: IconThemePayload = {
    icons: { _cs: { svg: 'https://theme/cs.svg' } }, fonts: [], fileNames: {}, fileExtensions: { cs: '_cs' }, folderNames: {}, folderNamesExpanded: {},
    languageFileNames: {}, languageFileExtensions: {},
};

const post = (data: SolutionUiCmd) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });
const temporaryInputs = (container: HTMLElement) => container.querySelectorAll('.tree-node input');

/** A message as the extension sends it, what the view had before (the solution loaded or not), and what it shows after */
type Recorded<M extends SolutionUiCmd> = { message: M; loaded: boolean; before?(container: HTMLElement): void; shows(container: HTMLElement): void };
// One recorded message per type: a type missing here is a compile error, so a new message needs a handler in the view and this line
const recorded: { [K in SolutionUiCmd['type']]: Recorded<Extract<SolutionUiCmd, { type: K }>> } = {
    solutionData: {
        message: { type: 'solutionData', payload: { projects } }, loaded: false,
        shows: container => expect([...container.querySelectorAll('.tree-node')].map(node => node.textContent)).toEqual(['App', 'Api', 'Program.cs']),
    },
    error: {
        message: { type: 'error', payload: { message: 'App.sln is not a solution file' } }, loaded: false,
        shows: container => expect(container.textContent).toContain('Could not load the solution: App.sln is not a solution file'),
    },
    hideLoading: {
        message: { type: 'hideLoading' }, loaded: false,
        shows: container => {
            expect(container.textContent).not.toContain('Loading the solution...');
            expect(container.textContent).toContain('No solution found');
        },
    },
    toolbarState: {
        message: {
            type: 'toolbarState', payload: {
                configuration: 'Release | x64', configurations: ['Debug', 'Release'], activeConfiguration: 'Release', platforms: ['x64'], activePlatform: 'x64',
                frameworks: [], showAllFiles: false, previewSelectedItems: true,
            },
        },
        loaded: true,
        shows: container => expect(container.querySelector('[aria-label^="Solution Configuration"]')?.textContent).toBe('Release | x64'),
    },
    addTemporaryNode: {
        message: { type: 'addTemporaryNode', payload: { nodeId: id('new'), nodeType: 'file', parentNodeId: id('project') } }, loaded: true,
        shows: container => expect(temporaryInputs(container)).toHaveLength(1),
    },
    removeTemporaryNodes: {
        message: { type: 'removeTemporaryNodes', payload: { parentPath: 'project' } }, loaded: true,
        before: container => {
            post({ type: 'addTemporaryNode', payload: { nodeId: id('new'), nodeType: 'file', parentNodeId: id('project') } });
            expect(temporaryInputs(container)).toHaveLength(1);
        },
        shows: container => expect(temporaryInputs(container)).toHaveLength(0),
    },
    removeTemporaryNode: {
        message: { type: 'removeTemporaryNode', payload: { nodeId: id('new') } }, loaded: true,
        before: container => {
            post({ type: 'addTemporaryNode', payload: { nodeId: id('new'), nodeType: 'file', parentNodeId: id('project') } });
            expect(temporaryInputs(container)).toHaveLength(1);
        },
        shows: container => expect(temporaryInputs(container)).toHaveLength(0),
    },
    startRename: {
        message: { type: 'startRename', payload: { nodeId: id('file') } }, loaded: true,
        shows: container => expect((container.querySelector('.tree-node input') as HTMLInputElement | null)?.value).toBe('Program.cs'),
    },
    selectNode: {
        message: { type: 'selectNode', payload: { nodeId: id('file') } }, loaded: true,
        shows: container => expect(container.querySelector('.tree-node.selected')?.textContent).toBe('Program.cs'),
    },
    diagnostics: {
        message: { type: 'diagnostics', payload: { markers: { file: { severity: 'error', errors: 1, warnings: 0, infos: 0 } } as unknown as DiagnosticMarkers } }, loaded: true,
        shows: container => expect(container.querySelector('.diagnostic-error')?.textContent).toBe('Program.cs'),
    },
    iconTheme: {
        message: { type: 'iconTheme', payload: { theme } }, loaded: true,
        shows: container => expect(container.querySelector('.node-icon img')?.getAttribute('src')).toBe('https://theme/cs.svg'),
    },
    recentSolutions: {
        // Listed while no solution is open (an empty tree), as Visual Studio's start window does
        message: { type: 'recentSolutions', payload: { items: [{ path: '/pin/Pinned.sln', name: 'Pinned.sln', folder: '/pin', pinned: true }, { path: '/old/Legacy.sln', name: 'Legacy.sln', folder: '/old', pinned: false }] } }, loaded: false,
        before: () => post({ type: 'solutionData', payload: { projects: [] } }),
        shows: container => {
            expect([...container.querySelectorAll('.recent-solutions .recent-open')].map(button => button.textContent)).toEqual(['Pinned.sln/pin', 'Legacy.sln/old']);
            expect([...container.querySelectorAll('.recent-solutions .recent-pin')].map(button => button.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
        },
    },
    activeFileChanged: {
        // Nothing in the tree shows it (the extension selects the node with selectNode)
        message: { type: 'activeFileChanged', payload: { filePath: '/repo/Api/Program.cs' } }, loaded: true,
        shows: container => {
            expect(container.querySelector('.tree-node.selected')).toBeNull();
            expect(container.querySelectorAll('.tree-node')).toHaveLength(3);
        },
    },
};

describe('the Solution Explorer webview and the messages of the extension', () => {
    it.each(Object.keys(recorded) as SolutionUiCmd['type'][])('%s', type => {
        const entry = recorded[type] as Recorded<SolutionUiCmd>;
        const { container, unmount } = render(<App />);
        if (entry.loaded) {
            post({ type: 'solutionData', payload: { projects } });
        }
        entry.before?.(container);
        post(entry.message);
        entry.shows(container);
        unmount();
    });

    it('a click on a recent solution asks the extension to open it', () => {
        const { container, unmount } = render(<App />);
        post({ type: 'solutionData', payload: { projects: [] } });
        post({ type: 'recentSolutions', payload: { items: [{ path: '/old/Legacy.sln', name: 'Legacy.sln', folder: '/old', pinned: false }] } });
        posted.length = 0;
        act(() => (container.querySelector('.recent-solutions .recent-open') as HTMLButtonElement).click());
        expect(posted).toEqual([{ type: 'openRecentSolution', payload: { path: '/old/Legacy.sln' } }]);
        unmount();
    });

    it('Ctrl+click opens a recent solution in a new window, the pin button pins it to the top', () => {
        const { container, unmount } = render(<App />);
        post({ type: 'solutionData', payload: { projects: [] } });
        post({ type: 'recentSolutions', payload: { items: [{ path: '/old/Legacy.sln', name: 'Legacy.sln', folder: '/old', pinned: false }] } });
        posted.length = 0;
        act(() => { (container.querySelector('.recent-solutions .recent-open') as HTMLButtonElement).dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); });
        act(() => (container.querySelector('.recent-solutions .recent-pin') as HTMLButtonElement).click());
        expect(posted).toEqual([
            { type: 'openRecentSolution', payload: { path: '/old/Legacy.sln', newWindow: true } },
            { type: 'pinRecentSolution', payload: { path: '/old/Legacy.sln', pinned: true } },
        ]);
        unmount();
    });

    it('asks for the solution once when it opens', () => {
        posted.length = 0;
        const { unmount } = render(<App />);
        expect(posted.filter(message => message.type === 'getSolutionData')).toHaveLength(1);
        unmount();
    });
});
