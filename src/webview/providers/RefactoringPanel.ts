import * as vscode from 'vscode';
import { RefactorChoice, RefactorForm, RefactorRequest, RefactorMessage, refactorRequests } from '../../types/refactoring';
import { activeSyntaxPalette } from '../../services/refactoring/themeColors';
import { OpenPanels, PanelHost } from './panelHost';
import type { FeatureContext } from '../../features/featureContext';
import { logger } from '../../core/logger';
import { assertNever } from '../../core/assertNever';

const log = logger('RefactoringPanel');

/**
 * The form a refactoring that needs choices asks them in: an editor tab in the active group, like a dialog.
 * Resolves with the choice on OK; with undefined on Cancel, ESC (while the form has focus) or closing the tab.
 */
export class RefactoringPanel {
    private static readonly open = new OpenPanels<RefactoringPanel>();

    static pick(ctx: FeatureContext, title: string, form: RefactorForm): Promise<RefactorChoice | undefined> {
        // One at a time: a second refactoring cancels the first one
        this.open.get()?.host.dispose();
        return new Promise(resolve => {
            this.open.add(undefined, new RefactoringPanel(ctx.extensionUri, title, form, resolve));
        });
    }

    readonly host: PanelHost<RefactorMessage>;

    private constructor(extensionUri: vscode.Uri, title: string, form: RefactorForm, private readonly done: (choice: RefactorChoice | undefined) => void) {
        // A form like a dialog: not kept while another tab is in front
        this.host = new PanelHost({ viewType: 'shinobi.refactor', title, extensionUri, bundle: 'refactor-view', retainContextWhenHidden: false, log });
        let settled = false;
        const settle = (choice: RefactorChoice | undefined) => {
            if (!settled) {
                settled = true;
                this.done(choice);
            }
        };
        this.host.onRequest(refactorRequests, (request: RefactorRequest) => {
            switch (request.type) {
                case 'ready':
                    void this.host.post({ type: 'form', title, form, palette: activeSyntaxPalette() });
                    break;
                case 'submit':
                    settle(request.choice);
                    this.host.dispose();
                    break;
                case 'cancel':
                    this.host.dispose();
                    break;
                default:
                    // The contract allows no other type (types/messageSchema.ts dropped it); a new type without its case does not compile
                    assertNever(request, unknown => log.warn('Unknown message type:', (unknown as { type?: unknown })?.type));
            }
        }, 'log');
        // Another colour theme while the form is open: the code in it takes the new theme's colours (the old ones could be unreadable
        // on the new background, a dark theme's on white)
        this.host.register(vscode.window.onDidChangeActiveColorTheme(() => void this.host.post({ type: 'palette', palette: activeSyntaxPalette() })));
        this.host.onDidDispose(() => settle(undefined));
    }
}
