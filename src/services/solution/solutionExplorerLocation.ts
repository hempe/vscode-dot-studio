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

const moveViews = (viewId: string, destinationId: string, mayFail = false): LocationCommand =>
    ({ command: 'vscode.moveViews', args: [{ viewIds: [viewId], destinationId }], ...(mayFail ? { mayFail } : {}) });
const focusEditor: LocationCommand = { command: 'workbench.action.focusActiveEditorGroup', args: [] };

/** The commands that put the view where the setting says; manual: none (the view stays where it was dragged) */
export function solutionExplorerLocationPlan(location: string | undefined, viewId: string): LocationPlan {
    if (location === 'manual') {
        return { commands: [] };
    }
    const sidebar: LocationCommand[] = [
        moveViews(viewId, ownContainer, true),
        { command: `${ownContainer}.resetViewContainerLocation`, args: [] },
        focusEditor,
    ];
    const destination = location ? containers.get(location) : undefined;
    return destination
        ? { commands: [moveViews(viewId, destination), focusEditor], otherwise: sidebar }
        : { commands: sidebar };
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
    const plan = solutionExplorerLocationPlan(location, viewId);
    try {
        await run(plan.commands, execute);
    } catch (error) {
        if (!plan.otherwise) {
            throw error;
        }
        await run(plan.otherwise, execute);
    }
}
