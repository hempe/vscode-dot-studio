// Where shinobi.solutionExplorer.location puts the Solution Explorer: the commands to run, without vscode (unit-tested).
// The view is contributed once, to its activity bar container; only "vscode.moveViews" puts it elsewhere (the secondary side bar,
// VS Code's Explorer), and only moving it into its own container again brings it back from there: resetting the container's
// location moves the container (out of the panel, say), not a view that left it.
// "vscode.moveViews" takes the view container's full id (workbench.view.extension.<id> for an extension's container) and does
// nothing for an unknown one; it opens the destination with the focus, so the editor takes the focus back afterwards.

export interface LocationCommand {
    command: string;
    args: unknown[];
    /** A host without the command (older VS Code cores) goes on with the next command */
    mayFail?: boolean;
}

export interface LocationPlan {
    commands: LocationCommand[];
    /** Run instead when one of the commands fails (a host without that view container: the view belongs in the left side bar) */
    otherwise?: LocationCommand[];
}

const ownContainer = 'workbench.view.extension.shinobi-solution-explorer';
const containers = new Map([
    ['secondary-sidebar', 'workbench.view.extension.shinobi-solution-explorer-secondary-sidebar'],
    ['explorer', 'workbench.view.explorer'],
]);

const moveViews = (viewIds: string[], destinationId: string, mayFail = false): LocationCommand =>
    ({ command: 'vscode.moveViews', args: [{ viewIds, destinationId }], ...(mayFail ? { mayFail } : {}) });
const focusEditor: LocationCommand = { command: 'workbench.action.focusActiveEditorGroup', args: [] };

/**
 * The commands that put the view where the setting says; manual: none (the view stays where it was dragged). `alsoMoved`: views of our
 * container that go with it, below it (Endpoints Explorer), so the container is left empty and its activity bar icon goes away
 */
export function solutionExplorerLocationPlan(location: string | undefined, viewId: string, alsoMoved: string[] = []): LocationPlan {
    if (location === 'manual') {
        return { commands: [] };
    }
    const viewIds = [viewId, ...alsoMoved];
    const sidebar: LocationCommand[] = [
        moveViews(viewIds, ownContainer, true),
        { command: `${ownContainer}.resetViewContainerLocation`, args: [] },
        focusEditor,
    ];
    const destination = location ? containers.get(location) : undefined;
    return destination
        ? { commands: [moveViews(viewIds, destination), focusEditor], otherwise: sidebar }
        : { commands: sidebar };
}

/** The setting's value as the plan reads it: an unknown or missing value is the default, sidebar */
const normalized = (location: string | undefined): string =>
    location === 'manual' || (location !== undefined && containers.has(location)) ? location : 'sidebar';

/**
 * The location to apply when the extension starts, undefined for none. Where the view sits is workbench state that VS Code keeps, so a
 * location applied once stays; and every command of a plan opens the view's container with the focus, also when the view is already
 * there: run at every start, it closed a Quick Open (Ctrl+P) opened meanwhile and took the focus (#67). So only a location that differs
 * from the one applied last (`lastApplied`, kept per profile; undefined when never applied) is applied; a change of the setting applies
 * it at once anyway.
 */
export function locationToApplyAtStartup(location: string | undefined, lastApplied: string | undefined): string | undefined {
    const wanted = normalized(location);
    return wanted === 'manual' || (lastApplied !== undefined && normalized(lastApplied) === wanted) ? undefined : wanted;
}

/**
 * What to run when the extension starts: the plan of a location to apply, else the view shown without taking the focus (`<view>.focus`
 * with preserveFocus opens it as VS Code's own command does, the focus stays). Run at every start, the plan had also brought the Solution
 * Explorer to the front, and only that showed it in a folder opened for the first time, where VS Code shows its Explorer: the solution
 * was then not looked for at all (no pick of several solutions, no "Could not load"). manual: nothing.
 */
export function solutionExplorerStartupPlan(location: string | undefined, lastApplied: string | undefined, viewId: string, alsoMoved: string[] = []): LocationPlan {
    if (normalized(location) === 'manual') {
        return { commands: [] };
    }
    const apply = locationToApplyAtStartup(location, lastApplied);
    return apply !== undefined
        ? solutionExplorerLocationPlan(apply, viewId, alsoMoved)
        : { commands: [{ command: `${viewId}.focus`, args: [{ preserveFocus: true }] }] };
}

/**
 * The location applied last, for the startup plan: the stored one (`stored`), unless it was applied with other views than `views` (stored
 * as `storedViews`, joined by commas; undefined before views were stored). A location applied before a view joined (Endpoints Explorer,
 * 1.5) is applied again once, so the new view follows the Solution Explorer. Not for sidebar and manual: the new view is contributed to
 * the own container, and manual moves nothing
 */
export function lastAppliedLocation(stored: string | undefined, storedViews: string | undefined, views: string[]): string | undefined {
    if (stored === undefined || storedViews === views.join(',')) {
        return stored;
    }
    const location = normalized(stored);
    return location === 'sidebar' || location === 'manual' ? stored : undefined;
}

type Execute = (command: string, ...args: unknown[]) => PromiseLike<unknown>;

async function run(commands: LocationCommand[], execute: Execute): Promise<void> {
    for (const { command, args, mayFail } of commands) {
        await Promise.resolve(execute(command, ...args)).catch(error => {
            if (!mayFail) {
                throw error;
            }
        });
    }
}

/** Runs the plan of the location; rejects when the fallback fails too (a host without these commands) */
export async function applySolutionExplorerLocation(location: string | undefined, viewId: string, execute: Execute): Promise<void> {
    await runSolutionExplorerPlan(solutionExplorerLocationPlan(location, viewId), execute);
}

/** Runs a plan; its fallback when one of its commands fails; rejects when the fallback fails too */
export async function runSolutionExplorerPlan(plan: LocationPlan, execute: Execute): Promise<void> {
    try {
        await run(plan.commands, execute);
    } catch (error) {
        if (!plan.otherwise) {
            throw error;
        }
        await run(plan.otherwise, execute);
    }
}
