// The Solution Explorer webview's link to the extension: what it asks for, and how the tree follows the extension's messages
import { beforeEach, describe, expect, it, vi } from "vitest";

import { act, renderHook } from '@testing-library/react';
import { useVsCodeApi } from '../../../../webview/solution-view/hooks/useVsCodeApi';
import { ProjectNode, SolutionData } from '../../../../types';
import { NodeIdString } from '../../../../types/nodeId';
import { SolutionUiCmd } from '../../../../types/commands/ui';

const postMessage = vi.fn();
(window as unknown as { acquireVsCodeApi: () => unknown }).acquireVsCodeApi = () => ({ postMessage, setState: vi.fn(), getState: vi.fn() });

const id = (name: string) => name as NodeIdString;
const node = (name: string, type: ProjectNode['type'], children?: ProjectNode[]): ProjectNode =>
    ({ nodeId: id(name), name, type, expanded: !!children, hasChildren: !!children?.length, children });

const solution = (): SolutionData => ({
    projects: [node('App.sln', 'solution', [
        node('Web', 'project', [node('Pages', 'folder', [node('Index.cshtml', 'file')]), node('Program.cs', 'file')]),
    ])],
} as SolutionData);

const send = (message: SolutionUiCmd | { type: string; payload?: unknown }) =>
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: message })); });

const find = (nodes: ProjectNode[] | undefined, nodeId: string): ProjectNode | undefined => {
    for (const n of nodes ?? []) {
        const found = n.nodeId === nodeId ? n : find(n.children, nodeId);
        if (found) { return found; }
    }
    return undefined;
};
const names = (nodes: ProjectNode[] | undefined) => (nodes ?? []).map(n => n.name);

beforeEach(() => { postMessage.mockClear(); });

describe('Solution Explorer webview and extension', () => {
    it('asks for the solution when it opens and shows loading until it arrives', () => {
        const { result } = renderHook(() => useVsCodeApi());
        expect(postMessage).toHaveBeenCalledWith({ type: 'getSolutionData' });
        expect(result.current.loading).toBe(true);
        expect(result.current.solutionData).toBeNull();

        send({ type: 'solutionData', payload: solution() });
        expect(result.current.loading).toBe(false);
        expect(names(result.current.solutionData?.projects)).toEqual(['App.sln']);
    });

    it('shows why the solution could not be loaded, until a solution arrives', () => {
        const { result } = renderHook(() => useVsCodeApi());
        send({ type: 'error', payload: { message: 'App.sln is not a solution file' } });
        expect(result.current.loadError).toBe('App.sln is not a solution file');
        expect(result.current.loading).toBe(false);

        send({ type: 'solutionData', payload: solution() });
        expect(result.current.loadError).toBeNull();
    });

    it('stops showing loading when told to, without a solution', () => {
        const { result } = renderHook(() => useVsCodeApi());
        send({ type: 'hideLoading' });
        expect(result.current.loading).toBe(false);
        expect(result.current.refreshing).toBe(false);
        expect(result.current.solutionData).toBeNull();
    });

    it('keeps the toolbar, the error markers and the file icon theme the extension sends', () => {
        const { result } = renderHook(() => useVsCodeApi());
        const toolbar = { configuration: 'Debug' };
        const markers = { [id('Program.cs')]: { errors: 1, warnings: 0 } };
        const theme = { icons: {}, fonts: [] };
        send({ type: 'toolbarState', payload: toolbar });
        send({ type: 'diagnostics', payload: { markers } });
        send({ type: 'iconTheme', payload: { theme } });
        send({ type: 'activeFileChanged', payload: {} });
        send({ type: 'somethingNew', payload: {} });
        expect(result.current.toolbar).toEqual(toolbar);
        expect(result.current.markers).toEqual(markers);
        expect(result.current.iconTheme).toEqual(theme);
    });

    it('keeps unchanged rows as they were when the solution is sent again, and takes the changed ones', () => {
        const { result } = renderHook(() => useVsCodeApi());
        send({ type: 'solutionData', payload: solution() });
        const programBefore = find(result.current.solutionData?.projects, 'Program.cs');

        const next = solution();
        Object.assign(find(next.projects, 'Web')!, { isStartupProject: true });
        send({ type: 'solutionData', payload: next });

        expect(find(result.current.solutionData?.projects, 'Program.cs')).toBe(programBefore);
        expect(find(result.current.solutionData?.projects, 'Web')?.isStartupProject).toBe(true);
    });

    describe('creating a file or folder in the tree', () => {
        it('adds an empty row being edited at the end of the opened parent', () => {
            const { result } = renderHook(() => useVsCodeApi());
            send({ type: 'solutionData', payload: solution() });
            send({ type: 'addTemporaryNode', payload: { parentNodeId: id('Pages'), nodeId: id('new'), nodeType: 'file' } });
            const pages = find(result.current.solutionData?.projects, 'Pages')!;
            expect(pages.expanded).toBe(true);
            expect(pages.children?.map(c => c.nodeId)).toEqual(['Index.cshtml', 'new']);
            expect(pages.children?.[1]).toMatchObject({ name: '', isTemporary: true, isEditing: true, type: 'file' });
        });

        it('opens an empty parent to show the new row', () => {
            const { result } = renderHook(() => useVsCodeApi());
            send({ type: 'solutionData', payload: solution() });
            send({ type: 'addTemporaryNode', payload: { parentNodeId: id('Index.cshtml'), nodeId: id('nested'), nodeType: 'folder' } });
            expect(find(result.current.solutionData?.projects, 'Index.cshtml')?.children?.map(c => c.nodeId)).toEqual(['nested']);
        });

        it('does nothing before the solution has arrived or without a parent', () => {
            const { result } = renderHook(() => useVsCodeApi());
            send({ type: 'addTemporaryNode', payload: { parentNodeId: id('Pages'), nodeId: id('new'), nodeType: 'file' } });
            send({ type: 'removeTemporaryNodes', payload: { parentPath: 'Pages' } });
            expect(result.current.solutionData).toBeNull();

            send({ type: 'solutionData', payload: solution() });
            const before = result.current.solutionData;
            send({ type: 'addTemporaryNode', payload: { parentNodeId: '' as NodeIdString, nodeId: id('new'), nodeType: 'file' } });
            send({ type: 'removeTemporaryNodes', payload: { parentPath: '' } });
            expect(result.current.solutionData).toBe(before);
        });

        it('removes the new rows of a parent when the extension says so', () => {
            const { result } = renderHook(() => useVsCodeApi());
            send({ type: 'solutionData', payload: solution() });
            send({ type: 'addTemporaryNode', payload: { parentNodeId: id('Pages'), nodeId: id('new'), nodeType: 'file' } });
            send({ type: 'removeTemporaryNodes', payload: { parentPath: 'Pages' } });
            expect(names(find(result.current.solutionData?.projects, 'Pages')?.children)).toEqual(['Index.cshtml']);
        });

        it('removes the new row whose name the extension refused (#39)', () => {
            const { result } = renderHook(() => useVsCodeApi());
            send({ type: 'solutionData', payload: solution() });
            send({ type: 'addTemporaryNode', payload: { parentNodeId: id('Pages'), nodeId: id('new'), nodeType: 'file' } });
            send({ type: 'removeTemporaryNode', payload: { nodeId: id('new') } });
            expect(find(result.current.solutionData?.projects, 'new')).toBeUndefined();
            expect(names(find(result.current.solutionData?.projects, 'Pages')?.children)).toEqual(['Index.cshtml']);
        });

        it('Escape removes the new row without asking the extension', () => {
            const { result } = renderHook(() => useVsCodeApi());
            send({ type: 'solutionData', payload: solution() });
            send({ type: 'addTemporaryNode', payload: { parentNodeId: id('Pages'), nodeId: id('new'), nodeType: 'file' } });
            postMessage.mockClear();

            act(() => result.current.handleProjectAction({ action: 'cancelTemporaryNode', nodeId: id('new') } as never));
            expect(find(result.current.solutionData?.projects, 'new')).toBeUndefined();
            expect(names(find(result.current.solutionData?.projects, 'Pages')?.children)).toEqual(['Index.cshtml']);
            expect(postMessage).not.toHaveBeenCalled();
        });

        it('Escape before the solution has arrived changes nothing', () => {
            const { result } = renderHook(() => useVsCodeApi());
            act(() => result.current.handleProjectAction({ action: 'cancelTemporaryNode', nodeId: id('new') } as never));
            expect(result.current.solutionData).toBeNull();
        });
    });

    it('sends actions, opening and closing nodes and toolbar clicks to the extension', () => {
        const { result } = renderHook(() => useVsCodeApi());
        postMessage.mockClear();
        const action = { action: 'openFile', nodeId: id('Program.cs') } as never;
        act(() => {
            result.current.handleProjectAction(action);
            result.current.expandNode(id('Web'));
            result.current.collapseNode(id('Web'));
            result.current.toolbarAction('build' as never);
            result.current.toolbarChoose('configuration' as never, 'Release');
        });
        expect(postMessage.mock.calls.map(([m]) => m)).toEqual([
            { type: 'projectAction', payload: action },
            { type: 'expandNode', payload: { nodeId: 'Web' } },
            { type: 'collapseNode', payload: { nodeId: 'Web' } },
            { type: 'toolbarAction', payload: { action: 'build' } },
            { type: 'toolbarAction', payload: { action: 'configuration', value: 'Release' } },
        ]);
    });

    it('stops listening to the extension when the view closes', () => {
        const { result, unmount } = renderHook(() => useVsCodeApi());
        unmount();
        send({ type: 'solutionData', payload: solution() });
        expect(result.current.solutionData).toBeNull();
    });
});
