// Folders and files without a solution: what the Solution Explorer opens
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const ui = { offered: 0 };
vi.mock('vscode', () => ({
    window: {
        showQuickPick: async () => undefined,
        showInformationMessage: async () => { ui.offered++; return undefined; },
    },
    commands: { executeCommand: async () => undefined },
}), { virtual: true });

import { waitFor } from '@testing-library/react';
import { SolutionDiscovery } from '../../../../services/solution/solutionDiscovery';
import { recordPendingOpen } from '../../../../services/solution/pendingOpen';

class Memento {
    private values = new Map<string, unknown>();
    get<T>(key: string): T | undefined { return this.values.get(key) as T | undefined; }
    async update(key: string, value: unknown) { this.values.set(key, value); }
}

describe('SolutionDiscovery.discover', () => {
    let root: string;
    let globalState: Memento;
    const touch = (relative: string) => {
        const file = path.join(root, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, '<Project />');
        return file;
    };

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'discover-'));
        globalState = new Memento();
        SolutionDiscovery.initialize(new Memento() as never, globalState as never);
        ui.offered = 0;
    });

    it('a folder with projects and no solution gives them all as a temporary solution', async () => {
        const a = touch('src/A/A.csproj');
        const b = touch('src/B/B.fsproj');
        expect(await SolutionDiscovery.discover([root])).toEqual({ kind: 'temporary', key: root, name: path.basename(root), projects: [a, b] });
        expect(ui.offered).toBe(0);
    });

    it('a pending project file gives exactly that project, even next to others', async () => {
        const a = touch('src/A/A.csproj');
        touch('src/B/B.csproj');
        await recordPendingOpen(globalState, root, a);
        expect(await SolutionDiscovery.discover([root])).toEqual({ kind: 'temporary', key: a, name: 'A', projects: [a] });
    });

    it('a pending solution file is opened as it is, also when there are others', async () => {
        const one = touch('One.slnx');
        touch('Two.slnx');
        await recordPendingOpen(globalState, root, one);
        expect(await SolutionDiscovery.discover([root])).toEqual({ kind: 'solution', solutionPath: one });
    });

    it('a pending solution filter (.slnf) is opened as a solution: the solution service reads it', async () => {
        touch('App.slnx');
        const filter = touch('Web.slnf');
        await recordPendingOpen(globalState, root, filter);
        expect(await SolutionDiscovery.discover([root])).toEqual({ kind: 'solution', solutionPath: filter });
    });

    it('a folder with a solution and a filter opens the solution, like Visual Studio never opens a filter by itself', async () => {
        const sln = touch('App.sln');
        touch('App.slnf');
        expect(await SolutionDiscovery.discover([root])).toEqual({ kind: 'solution', solutionPath: sln });
        expect(ui.offered).toBe(0);
    });

    it('a folder with a solution opens that solution', async () => {
        const sln = touch('App.sln');
        touch('src/A/A.csproj');
        expect(await SolutionDiscovery.discover([root])).toEqual({ kind: 'solution', solutionPath: sln });
    });

    it('a folder without projects still offers Open Solution and Create New Project', async () => {
        touch('readme.txt');
        expect(await SolutionDiscovery.discover([root])).toBeNull();
        expect(ui.offered).toBe(1);
    });

    // #52: the discovery waited for the answer, and the tree's updates (a solution created or opened meanwhile) waited behind it
    it('does not wait for the answer to the offer, and offers once while it is open', async () => {
        touch('readme.txt');
        const vscode = await vi.importMock('vscode');
        let answer: (choice: string | undefined) => void = () => undefined;
        const shown = vi.spyOn(vscode.window, 'showInformationMessage').mockImplementation(() => new Promise(resolve => { answer = resolve; }));
        try {
            expect(await SolutionDiscovery.discover([root])).toBeNull();
            expect(await SolutionDiscovery.discover([root])).toBeNull();
            expect(shown).toHaveBeenCalledTimes(1);
            answer(undefined);
            // once the answer is through, the next discovery offers again (until then it offers nothing)
            await waitFor(async () => {
                expect(await SolutionDiscovery.discover([root])).toBeNull();
                expect(shown).toHaveBeenCalledTimes(2);
            });
        } finally {
            answer(undefined);
            shown.mockRestore();
        }
    });

    it('a folder without projects does not wait for the offer to be answered (#58)', async () => {
        touch('package.json');
        // A notification nobody has answered yet: its promise stays pending until the end of the test
        let answer: (value: null) => void = () => undefined;
        const offer = vi.spyOn(SolutionDiscovery, 'offerSolution').mockReturnValue(new Promise<null>(resolve => { answer = resolve; }));
        try {
            const result = await Promise.race([SolutionDiscovery.discover([root]), new Promise(resolve => setTimeout(() => resolve('still waiting'), 200))]);
            expect(result).toBeNull();
            expect(offer).toHaveBeenCalledTimes(1);
        } finally {
            answer(null);
            await new Promise(resolve => setTimeout(resolve, 0)); // deliberate: lets the answered offer finish before its spy is restored
            offer.mockRestore();
        }
    });

    it('a command started from the offer that fails is logged, not an unhandled rejection, and the next discovery offers again', async () => {
        touch('package.json');
        const unhandled: unknown[] = [];
        const listener = (reason: unknown) => unhandled.push(reason);
        process.on('unhandledRejection', listener);
        const offer = vi.spyOn(SolutionDiscovery, 'offerSolution').mockRejectedValueOnce(new Error('command failed'));
        try {
            expect(await SolutionDiscovery.discover([root])).toBeNull();
            await new Promise(resolve => setTimeout(resolve, 10)); // deliberate: an unhandled rejection is reported a moment later; checks none comes
            expect(unhandled).toEqual([]);
            offer.mockResolvedValueOnce(null);
            await SolutionDiscovery.discover([root]);
            expect(offer).toHaveBeenCalledTimes(2);
        } finally {
            process.off('unhandledRejection', listener);
            offer.mockRestore();
        }
    });
});
