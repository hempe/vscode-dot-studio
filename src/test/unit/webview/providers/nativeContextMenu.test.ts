const registered = new Map<string, (...args: any[]) => any>();

vi.mock('vscode', () => ({
    commands: {
        registerCommand: vi.fn((id: string, handler: (...args: any[]) => any) => {
            registered.set(id, handler);
            return { dispose: vi.fn() };
        }),
    },
}), { virtual: true });

import { beforeEach, describe, expect, test, vi } from "vitest";

import { registerNativeContextMenuCommands } from '../../../../webview/providers/nativeContextMenu';
import { menuCommands } from '../../../../core/contextMenus';
import { NodeIdString } from '../../../../types/nodeId';

describe('registerNativeContextMenuCommands', () => {
    const provider = {
        focusedNodeId: undefined as NodeIdString | undefined,
        runNodeAction: vi.fn(),
    };

    beforeEach(() => {
        registered.clear();
        provider.focusedNodeId = undefined;
        provider.runNodeAction.mockClear();
        registerNativeContextMenuCommands(provider as any);
    });

    test('registers a command per menu action, and the alias of the Add submenu\'s Service Reference...', () => {
        expect([...registered.keys()].sort()).toEqual([
            ...Object.keys(menuCommands).map(action => `shinobi.solutionExplorer.${action}`),
            'shinobi.solutionExplorer.addToProject.addServiceReference',
        ].sort());
    });

    test('the alias runs the action it stands for, on the clicked node', async () => {
        await registered.get('shinobi.solutionExplorer.addToProject.addServiceReference')!({ webviewSection: 'node', nodeType: 'project', nodeId: 'clicked' });

        expect(provider.runNodeAction).toHaveBeenCalledWith('addServiceReference', 'clicked');
    });

    test('uses the node from the context menu', async () => {
        provider.focusedNodeId = 'focused' as NodeIdString;

        await registered.get('shinobi.solutionExplorer.build')!({ webviewSection: 'node', nodeType: 'project', nodeId: 'clicked' });

        expect(provider.runNodeAction).toHaveBeenCalledWith('build', 'clicked');
    });

    test('falls back to the focused node when invoked by a key binding', async () => {
        provider.focusedNodeId = 'focused' as NodeIdString;

        await registered.get('shinobi.solutionExplorer.rename')!();

        expect(provider.runNodeAction).toHaveBeenCalledWith('rename', 'focused');
    });

    test('does nothing without a node', async () => {
        await registered.get('shinobi.solutionExplorer.deleteFile')!();

        expect(provider.runNodeAction).not.toHaveBeenCalled();
    });
});
