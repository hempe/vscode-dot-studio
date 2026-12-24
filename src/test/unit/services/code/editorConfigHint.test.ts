const getCommands = vi.fn();
const executeCommand = vi.fn();
const showInformationMessage = vi.fn();
vi.mock('vscode', () => ({
    commands: { getCommands: (...args: unknown[]) => getCommands(...args), executeCommand: (...args: unknown[]) => executeCommand(...args) },
    window: { showInformationMessage: (...args: unknown[]) => showInformationMessage(...args) },
}), { virtual: true });
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));

import { beforeEach, describe, expect, it, vi } from "vitest";

import * as path from 'path';
import { EditorConfigHint, isInFolder, RESTART_SERVER_COMMAND } from '../../../../services/code/editorConfigHint';

const root = path.resolve('/ws/shop');
const inRoot = (...parts: string[]) => path.join(root, ...parts);

describe('EditorConfigHint', () => {
    beforeEach(() => {
        getCommands.mockReset().mockResolvedValue(['other', RESTART_SERVER_COMMAND]);
        executeCommand.mockReset();
        showInformationMessage.mockReset().mockResolvedValue(undefined);
    });

    it('knows what is under the solution folder', () => {
        expect(isInFolder(inRoot('.editorconfig'), root)).toBe(true);
        expect(isInFolder(inRoot('src', 'App', '.editorconfig'), root)).toBe(true);
        expect(isInFolder(path.resolve('/ws/.editorconfig'), root)).toBe(false);
        expect(isInFolder(path.resolve('/ws/shop2/.editorconfig'), root)).toBe(false);
    });

    it('says it once per window, and the button restarts the language server', async () => {
        showInformationMessage.mockResolvedValue('Restart Language Server');
        const hint = new EditorConfigHint(() => root);
        await hint.created(inRoot('.editorconfig'));
        await hint.created(inRoot('src', '.editorconfig'));
        expect(showInformationMessage).toHaveBeenCalledTimes(1);
        expect(showInformationMessage).toHaveBeenCalledWith('Configure severity in Ctrl+. works again after the C# language server restarts.', 'Restart Language Server');
        expect(executeCommand).toHaveBeenCalledWith(RESTART_SERVER_COMMAND);
    });

    it('does not restart when the message is dismissed', async () => {
        await new EditorConfigHint(() => root).created(inRoot('.editorconfig'));
        expect(showInformationMessage).toHaveBeenCalledTimes(1);
        expect(executeCommand).not.toHaveBeenCalled();
    });

    it('stays quiet without a solution, outside its folder, or without the C# extension\'s restart command', async () => {
        await new EditorConfigHint(() => undefined).created(inRoot('.editorconfig'));
        await new EditorConfigHint(() => root).created(path.resolve('/elsewhere/.editorconfig'));
        getCommands.mockResolvedValue(['other']);
        const hint = new EditorConfigHint(() => root);
        await hint.created(inRoot('.editorconfig'));
        expect(showInformationMessage).not.toHaveBeenCalled();
        // the command comes later (the C# extension started): the hint can still show once
        getCommands.mockResolvedValue([RESTART_SERVER_COMMAND]);
        await hint.created(inRoot('.editorconfig'));
        expect(showInformationMessage).toHaveBeenCalledTimes(1);
    });
});
