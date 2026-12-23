import * as vscode from 'vscode';
import { lastAppliedLocation, runSolutionExplorerPlan, solutionExplorerLocationPlan, solutionExplorerStartupPlan } from '../services/solution/solutionExplorerLocation';
import { SolutionWebviewProvider } from '../webview/providers/SolutionWebviewProvider';
import { ENDPOINTS_VIEW } from '../features/endpoints/entry';

const APPLIED_LOCATION_KEY = 'shinobi.solutionExplorer.appliedLocation';
const APPLIED_VIEWS_KEY = 'shinobi.solutionExplorer.appliedViews';

/**
 * Where the Solution Explorer is (`shinobi.solutionExplorer.location`), at start and when the setting changes.
 *
 * The view is contributed once, to the activity bar container; "vscode.moveViews" puts it in the secondary sidebar or VS Code's
 * Explorer (hosts whose VS Code core has no secondary-sidebar containers, e.g. Trae, would otherwise warn about the view's
 * container not existing and fall back to the Explorer), and back into its own container for "sidebar".
 * Where a view container sits is workbench state, not something the manifest sets: a container can be left in the
 * panel (moved there once), which hides it away from the left and right sidebars. "sidebar" also resets it to its
 * default place, the activity bar, i.e. the left sidebar. The commands: services/solution/solutionExplorerLocation.ts
 * At startup the location only when the setting differs from the one applied last in this profile: its commands take the focus
 * even when the view is already in place, and closed a Quick Open opened meanwhile (#67). Otherwise the view is shown without the
 * focus, as the plan run at every start used to show it (a folder opened for the first time shows VS Code's Explorer)
 * Endpoints Explorer, below the Solution Explorer in our container, goes with it wherever the location puts it: our container is left
 * empty and its activity bar icon goes away. The views moved are stored with the location: one applied before a view joined is
 * applied again, once
 */
export function registerSolutionExplorerLocation(context: vscode.ExtensionContext): void {
    const movedWith = [ENDPOINTS_VIEW];
    const movedViews = [SolutionWebviewProvider.viewType, ...movedWith];
    const execute = (command: string, ...args: unknown[]) => vscode.commands.executeCommand(command, ...args);
    const apply = (startup: boolean) => {
        const setting = vscode.workspace.getConfiguration('shinobi.solutionExplorer').get<string>('location', 'sidebar');
        const lastApplied = lastAppliedLocation(context.globalState.get<string>(APPLIED_LOCATION_KEY), context.globalState.get<string>(APPLIED_VIEWS_KEY), movedViews);
        const plan = startup
            ? solutionExplorerStartupPlan(setting, lastApplied, SolutionWebviewProvider.viewType, movedWith)
            : solutionExplorerLocationPlan(setting, SolutionWebviewProvider.viewType, movedWith);
        // manual is remembered too: a value chosen after it moves the view again, wherever it was dragged
        void context.globalState.update(APPLIED_LOCATION_KEY, setting);
        void context.globalState.update(APPLIED_VIEWS_KEY, movedViews.join(','));
        void runSolutionExplorerPlan(plan, execute)
            .catch(() => { /* host without these commands: the view stays where it is */ });
    };
    apply(true);
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
        if (event.affectsConfiguration('shinobi.solutionExplorer.location')) {
            apply(false);
        }
    }));
}
