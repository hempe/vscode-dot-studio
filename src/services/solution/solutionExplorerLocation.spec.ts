import { applySolutionExplorerLocation, lastAppliedLocation, locationToApplyAtStartup, solutionExplorerLocationPlan, solutionExplorerStartupPlan } from './solutionExplorerLocation';

const view = 'shinobi-solution-webview';
const moveTo = (destinationId: string) => ({ command: 'vscode.moveViews', args: [{ viewIds: [view], destinationId }] });
const reset = { command: 'workbench.view.extension.shinobi-solution-explorer.resetViewContainerLocation', args: [] };
const focusEditor = { command: 'workbench.action.focusActiveEditorGroup', args: [] };
const names = (commands: { command: string; args: unknown[] }[]) => commands.map(c => c.command === 'vscode.moveViews'
    ? `move to ${(c.args[0] as { destinationId: string }).destinationId}` : c.command);

describe('solutionExplorerLocationPlan', () => {
    it('manual: does nothing', () => {
        expect(solutionExplorerLocationPlan('manual', view).commands).toEqual([]);
    });

    it('sidebar: moves the view back into its own container (from the Explorer or the secondary side bar), then resets the container', () => {
        const plan = solutionExplorerLocationPlan('sidebar', view);
        expect(plan.commands.map(c => ({ command: c.command, args: c.args }))).toEqual([moveTo('workbench.view.extension.shinobi-solution-explorer'), reset, focusEditor]);
    });

    it('sidebar: a host without vscode.moveViews still resets the container', () => {
        const plan = solutionExplorerLocationPlan('sidebar', view);
        expect(plan.commands[0].mayFail).toBe(true);
    });

    it('an unknown value is the default, sidebar', () => {
        expect(solutionExplorerLocationPlan('somewhere', view)).toEqual(solutionExplorerLocationPlan('sidebar', view));
        expect(solutionExplorerLocationPlan(undefined, view)).toEqual(solutionExplorerLocationPlan('sidebar', view));
    });

    it('secondary-sidebar: moves the view to the secondary side bar container, the left side bar when that fails', () => {
        const plan = solutionExplorerLocationPlan('secondary-sidebar', view);
        expect(names(plan.commands)).toEqual(['move to workbench.view.extension.shinobi-solution-explorer-secondary-sidebar', focusEditor.command]);
        expect(plan.otherwise).toEqual(solutionExplorerLocationPlan('sidebar', view).commands);
    });

    it("explorer: moves the view into VS Code's Explorer, the left side bar when that fails", () => {
        const plan = solutionExplorerLocationPlan('explorer', view);
        expect(names(plan.commands)).toEqual(['move to workbench.view.explorer', focusEditor.command]);
        expect(plan.otherwise).toEqual(solutionExplorerLocationPlan('sidebar', view).commands);
    });
});

describe('applySolutionExplorerLocation', () => {
    it('runs the commands in order', async () => {
        const run: string[] = [];
        await applySolutionExplorerLocation('explorer', view, async command => { run.push(command); });
        expect(run).toEqual(['vscode.moveViews', focusEditor.command]);
    });

    it('a failing command that may fail is skipped', async () => {
        const run: string[] = [];
        await applySolutionExplorerLocation('sidebar', view, async command => {
            if (command === 'vscode.moveViews') throw new Error('command not found');
            run.push(command);
        });
        expect(run).toEqual([reset.command, focusEditor.command]);
    });

    it('a failing move runs the fallback (the left side bar)', async () => {
        const run: string[] = [];
        await applySolutionExplorerLocation('secondary-sidebar', view, async (command, ...args) => {
            if ((args[0] as { destinationId?: string } | undefined)?.destinationId === 'workbench.view.extension.shinobi-solution-explorer-secondary-sidebar') throw new Error('no such container');
            run.push(names([{ command, args }])[0]);
        });
        expect(run).toEqual(['move to workbench.view.extension.shinobi-solution-explorer', reset.command, focusEditor.command]);
    });

    it('rejects when a command of the fallback fails', async () => {
        await expect(applySolutionExplorerLocation('sidebar', view, async command => {
            if (command === reset.command) throw new Error('no reset');
        })).rejects.toThrow('no reset');
    });
});

describe('locationToApplyAtStartup', () => {
    // Every command of a plan opens the view's container with the focus, also when the view is already there: run at each start, the
    // plan closed a Quick Open (Ctrl+P) opened meanwhile and took the focus (#67)
    it('the location applied before: nothing to do (the workbench kept where the view is)', () => {
        expect(locationToApplyAtStartup('sidebar', 'sidebar')).toBeUndefined();
        expect(locationToApplyAtStartup('explorer', 'explorer')).toBeUndefined();
    });

    it('never applied in this profile (the first start, or an update from a version that did not remember it): applies it', () => {
        expect(locationToApplyAtStartup('sidebar', undefined)).toBe('sidebar');
        expect(locationToApplyAtStartup(undefined, undefined)).toBe('sidebar');
    });

    it('changed while the extension did not run (settings sync, the settings file edited): applies it', () => {
        expect(locationToApplyAtStartup('secondary-sidebar', 'sidebar')).toBe('secondary-sidebar');
    });

    it('an unknown value counts as the default, sidebar', () => {
        expect(locationToApplyAtStartup('somewhere', 'sidebar')).toBeUndefined();
        expect(locationToApplyAtStartup(undefined, 'sidebar')).toBeUndefined();
    });

    it('manual: nothing to do', () => {
        expect(locationToApplyAtStartup('manual', undefined)).toBeUndefined();
        expect(locationToApplyAtStartup('manual', 'sidebar')).toBeUndefined();
    });
});

describe('solutionExplorerStartupPlan', () => {
    // The plan run at every start also brought the Solution Explorer to the front, and that is what showed it in a folder opened for the
    // first time (VS Code shows its Explorer there): without it the solution was not looked for, no pick of several solutions, no
    // "Could not load" (#67's first fix, 1.4 gate run 50423272510). The view is shown without taking the focus instead.
    const show = { commands: [{ command: `${view}.focus`, args: [{ preserveFocus: true }] }] };

    it('the location applied before: shows the view, the focus stays where it is', () => {
        expect(solutionExplorerStartupPlan('sidebar', 'sidebar', view)).toEqual(show);
        expect(solutionExplorerStartupPlan('explorer', 'explorer', view)).toEqual(show);
        expect(solutionExplorerStartupPlan(undefined, 'sidebar', view)).toEqual(show);
    });

    it('a location to apply: its plan (which shows the view)', () => {
        expect(solutionExplorerStartupPlan('sidebar', undefined, view)).toEqual(solutionExplorerLocationPlan('sidebar', view));
        expect(solutionExplorerStartupPlan('explorer', 'sidebar', view)).toEqual(solutionExplorerLocationPlan('explorer', view));
    });

    it('manual: nothing, as before', () => {
        expect(solutionExplorerStartupPlan('manual', 'manual', view)).toEqual({ commands: [] });
        expect(solutionExplorerStartupPlan('manual', undefined, view)).toEqual({ commands: [] });
    });
});

describe('views that move with the Solution Explorer (Endpoints Explorer)', () => {
    const endpoints = 'shinobi.endpointsExplorer';
    type Plan = { commands: { command: string; args: unknown[] }[]; otherwise?: { command: string; args: unknown[] }[] };
    const moved = (plan: Plan) => [...plan.commands, ...(plan.otherwise ?? [])]
        .filter(c => c.command === 'vscode.moveViews').map(c => (c.args[0] as { viewIds: string[] }).viewIds);

    it('every location moves them together, the Solution Explorer first (it stays above)', () => {
        for (const location of ['sidebar', 'secondary-sidebar', 'explorer']) {
            const ids = moved(solutionExplorerLocationPlan(location, view, [endpoints]));
            expect(ids.length).toBeGreaterThan(0);
            expect(ids.every(found => JSON.stringify(found) === JSON.stringify([view, endpoints]))).toBe(true);
        }
    });

    it('the startup plan of a location to apply moves them too; showing only focuses the Solution Explorer', () => {
        expect(solutionExplorerStartupPlan('explorer', 'sidebar', view, [endpoints])).toEqual(solutionExplorerLocationPlan('explorer', view, [endpoints]));
        expect(solutionExplorerStartupPlan('explorer', 'explorer', view, [endpoints]))
            .toEqual({ commands: [{ command: `${view}.focus`, args: [{ preserveFocus: true }] }] });
    });
});

describe('lastAppliedLocation', () => {
    it('the stored location counts as applied when the same views were moved with it', () => {
        expect(lastAppliedLocation('explorer', 'a,b', ['a', 'b'])).toBe('explorer');
    });

    it('a location applied before a view joined is applied again, so the new view follows (Endpoints Explorer in 1.5)', () => {
        expect(lastAppliedLocation('explorer', undefined, ['a', 'b'])).toBeUndefined();
        expect(lastAppliedLocation('secondary-sidebar', 'a', ['a', 'b'])).toBeUndefined();
    });

    it('sidebar and manual stay applied: the new view is contributed to the own container, and manual moves nothing', () => {
        expect(lastAppliedLocation('sidebar', undefined, ['a', 'b'])).toBe('sidebar');
        expect(lastAppliedLocation('manual', undefined, ['a', 'b'])).toBe('manual');
        expect(lastAppliedLocation(undefined, undefined, ['a', 'b'])).toBeUndefined();
    });
});
