import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { assertNever } from '../../core/assertNever';
import type { FeatureContext } from '../../features/featureContext';
import { removeReferencesEdit } from '../../services/references/unusedReferences';
import { UnusedReferenceRow, UnusedReferencesMessage, UnusedReferencesRequest, unusedReferencesRequests } from '../../types/unusedReferences';
import { OpenPanels, PanelHost } from './panelHost';
import { writeFileRetrying } from '../../services/shared/writeFileRetrying';

const log = logger('UnusedReferencesPanel');

/** Visual Studio's Remove Unused References dialog, in an editor tab: the unused references with Remove or Keep each, and Apply */
export class UnusedReferencesPanel {
    private static readonly open = new OpenPanels<UnusedReferencesPanel>(key => process.platform === 'win32' ? key.toLowerCase() : key);

    /** Opens the dialog of the project with the rows of a new analysis (one that is open already is replaced) */
    static show(ctx: FeatureContext, projectPath: string, rows: UnusedReferenceRow[]): UnusedReferencesPanel {
        this.open.get(projectPath)?.host.dispose();
        return this.open.add(projectPath, new UnusedReferencesPanel(ctx.extensionUri, projectPath, rows));
    }

    readonly host: PanelHost<UnusedReferencesMessage>;
    private readonly name: string;

    private constructor(extensionUri: vscode.Uri, private readonly projectPath: string, private readonly rows: UnusedReferenceRow[]) {
        this.name = path.basename(projectPath, path.extname(projectPath));
        this.host = new PanelHost({
            viewType: 'shinobi.removeUnusedReferences',
            title: t('Remove Unused References: {0}', this.name),
            extensionUri,
            bundle: 'unused-references',
            log,
        });
        this.host.onRequest(unusedReferencesRequests, (request: UnusedReferencesRequest) => this.handle(request));
    }

    private async handle(request: UnusedReferencesRequest): Promise<void> {
        switch (request.type) {
            case 'ready':
                await this.host.post({ type: 'state', state: { projectName: this.name, rows: this.rows } });
                break;
            case 'apply':
                await this.apply(request.remove);
                break;
            case 'cancel':
                this.host.dispose();
                break;
            default:
                assertNever(request, unknown => log.warn('Unknown message type:', (unknown as { type?: unknown })?.type));
        }
    }

    /** Removes the chosen references (only rows of this dialog) from the project file and closes the tab */
    private async apply(ids: readonly string[]): Promise<void> {
        const chosen = ids.filter(id => this.rows.some(row => row.id === id));
        if (chosen.length > 0) {
            const content = await fs.promises.readFile(this.projectPath, 'utf8');
            const edit = removeReferencesEdit(content, path.dirname(this.projectPath), chosen);
            if (edit.removed > 0) {
                await writeFileRetrying(this.projectPath, edit.content);
            }
            log.info(`Removed ${edit.removed} references from ${this.projectPath}`);
            void vscode.window.showInformationMessage(edit.removed === 1
                ? t('Removed 1 reference from {0}.', this.name)
                : t('Removed {0} references from {1}.', edit.removed, this.name));
        }
        this.host.dispose();
    }
}
