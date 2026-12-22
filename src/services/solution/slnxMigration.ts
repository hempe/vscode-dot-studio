import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { logger } from '../../core/logger';
import { sln } from '../../core/utils';
import { Settings } from '../shared/settings';
import { t } from '../../core/i18n';

const execFileAsync = promisify(execFile);
const log = logger('SlnxMigration');

const DECLINED_KEY = 'shinobi.slnxMigration.declined';

/** Where "Don't Ask Again" is remembered: per workspace, per solution file */
export class SlnxMigration {
    private static state: vscode.Memento | undefined;

    static initialize(state: vscode.Memento): void {
        this.state = state;
    }

    static isDeclined(solutionPath: string): boolean {
        return (this.state?.get<string[]>(DECLINED_KEY, []) ?? []).includes(solutionPath);
    }

    static async decline(solutionPath: string): Promise<void> {
        await this.state?.update(DECLINED_KEY, [...(this.state.get<string[]>(DECLINED_KEY, []) ?? []), solutionPath]);
    }
}

export interface SlnxMigrationDeps {
    /** Writes the .slnx next to the .sln (`dotnet sln migrate`) */
    migrate(solutionPath: string): Promise<void>;
    /** Opens a solution in the Solution Explorer */
    open(solutionPath: string): Promise<void>;
}

const migrateWithDotnet = async (solutionPath: string) => {
    await execFileAsync('dotnet', ['sln', solutionPath, 'migrate'], { cwd: path.dirname(solutionPath), timeout: 60000 });
};

/**
 * .slnx is the current solution format (the default since the .NET 10 SDK): offers to convert a .sln with
 * `dotnet sln migrate`, then to delete the .sln, and opens the .slnx
 */
export async function offerSlnxMigration(solutionPath: string, deps: Partial<SlnxMigrationDeps> & Pick<SlnxMigrationDeps, 'open'>): Promise<void> {
    const migrate = deps.migrate ?? migrateWithDotnet;
    if (sln(solutionPath) !== '.sln' || SlnxMigration.isDeclined(solutionPath) || !Settings.offerSlnxConversion()) {
        return;
    }
    const slnxPath = solutionPath.replace(/\.sln$/i, '.slnx');
    if (fs.existsSync(slnxPath)) {
        return;
    }

    const name = path.basename(solutionPath);
    const convert = t('Convert');
    const notNow = t('Not Now');
    const never = t("Don't Ask Again");
    const choice = await vscode.window.showInformationMessage(
        t('{0} uses the old solution format. Convert it to .slnx, the format of Visual Studio 2022 17.13 and later and the .NET 10 SDK?', name),
        convert, notNow, never);
    if (choice === never) {
        await SlnxMigration.decline(solutionPath);
    }
    if (choice !== convert) {
        return;
    }

    try {
        await migrate(solutionPath);
    } catch (error) {
        log.error(`Converting ${solutionPath} failed:`, error);
        const reason = error instanceof Error ? error.message : String(error);
        vscode.window.showErrorMessage(t('Converting {0} failed (dotnet sln migrate needs the .NET SDK 9.0.200 or later): {1}', name, reason));
        return;
    }

    const remove = t('Delete {0}', name);
    const keep = t('Keep Both');
    const answer = await vscode.window.showWarningMessage(
        t('Created {0}. Delete {1}? Teammates on older Visual Studio versions (before 2022 17.13) still need it; with both files you are asked which solution to open each time.',
            path.basename(slnxPath), name),
        { modal: true }, remove, keep);
    if (answer === remove) {
        await fs.promises.rm(solutionPath, { force: true });
    }
    await deps.open(slnxPath);
}
