import * as vscode from 'vscode';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { t } from '../../core/i18n';
import { recentLog } from '../../core/recentLog';
import { CSHARP_EXTENSIONS, ROSLYN_HOST_EXTENSION } from '../shared/csharpExtensionCheck';
import { SolutionService } from '../solution/solutionService';
import { buildReport, homeFolderVariants, issueUrl, redactSecrets, replaceHomeFolder, ReportInfo } from './issueReport';

/** What a caller can put into the issue (a message's Report Issue button: what went wrong) */
export interface ReportIssueOptions {
    title?: string;
    description?: string;
}

/** Runs `dotnet <args>` in `cwd` and gives its output, or why it did not run (never throws) */
export type RunDotnet = (args: string[], cwd: string | undefined) => Promise<string>;

const DEV_KIT = 'ms-dotnettools.csdevkit';
const ISSUES = 'https://github.com/hempe/vscode-dot-studio/issues';
/** How many of the log's newest lines go into the report */
const LOG_LINES = 50;

const runDotnet: RunDotnet = (args, cwd) => new Promise(resolve => {
    execFile('dotnet', args, { cwd, timeout: 20000, env: { ...process.env, DOTNET_NOLOGO: '1' } }, (error, stdout) =>
        resolve(error ? `(dotnet ${args.join(' ')} did not run: ${error.message.split('\n')[0]})` : stdout.trim()));
});

/** The versions, the solution's shape and the log's newest lines; no environment variables, no settings, no NuGet.Config */
export async function collectReportInfo(extension: vscode.Extension<unknown>, options: ReportIssueOptions, run: RunDotnet = runDotnet): Promise<ReportInfo> {
    const solution = SolutionService.getActiveSolution();
    const folder = solution ? path.dirname(solution.solutionPath) : vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const [sdks, workspaceSdk] = await Promise.all([run(['--list-sdks'], folder), run(['--version'], folder)]);
    const version = (ext: vscode.Extension<unknown> | undefined) => String((ext?.packageJSON as { version?: string } | undefined)?.version ?? '');
    return {
        description: options.description,
        editor: { name: vscode.env.appName, version: vscode.version, host: vscode.env.appHost, remote: vscode.env.remoteName, language: vscode.env.language },
        extension: { id: extension.id, version: version(extension) },
        csharp: [...Object.values(CSHARP_EXTENSIONS), ROSLYN_HOST_EXTENSION].flatMap(id => {
            const csharp = vscode.extensions.getExtension(id);
            return csharp ? [{ id, version: version(csharp), active: csharp.isActive }] : [];
        }),
        devKit: vscode.extensions.getExtension(DEV_KIT) ? version(vscode.extensions.getExtension(DEV_KIT)) : undefined,
        sdks,
        workspaceSdk,
        os: `${os.type()} ${os.release()} ${os.arch()}`,
        solution: solution ? { format: path.extname(solution.solutionPath).toLowerCase(), projects: solution.projects.size } : undefined,
        log: recentLog.lines(LOG_LINES),
    };
}

/**
 * Report Issue...: collects the versions and the log, offers to replace the home folder with ~, shows the text in an editor to review
 * and change, and only on "Open Issue on GitHub" opens a new issue in the browser with that text (which the user submits there).
 */
export async function reportIssue(extension: vscode.Extension<unknown>, options: ReportIssueOptions = {}, run: RunDotnet = runDotnet): Promise<void> {
    const info = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: t('Collecting the versions and the log for the issue...') },
        () => collectReportInfo(extension, options, run));
    let text = redactSecrets(buildReport(info));

    const home = os.homedir();
    const withoutHome = replaceHomeFolder(text, homeFolderVariants(home, process.platform));
    if (withoutHome.count > 0) {
        const replace = t('Replace with ~');
        const keep = t('Keep');
        const answer = await vscode.window.showInformationMessage(
            withoutHome.count === 1
                ? t('The report names your home folder ({0}) in 1 place. Replace it with ~, so your user name is not in the issue?', home)
                : t('The report names your home folder ({0}) in {1} places. Replace it with ~, so your user name is not in the issue?', home, withoutHome.count),
            { modal: true }, replace, keep);
        if (answer === undefined) {
            return;
        }
        if (answer === replace) {
            text = withoutHome.text;
        }
    }

    const document = await vscode.workspace.openTextDocument({ language: 'markdown', content: text });
    await vscode.window.showTextDocument(document, { preview: false });
    const open = t('Open Issue on GitHub');
    const answer = await vscode.window.showInformationMessage(
        t('Review the report in the editor and change or remove what you do not want to share. Nothing is sent before you choose "{0}"; the issue opens in your browser, where you submit it.', open),
        open);
    if (answer !== open) {
        return;
    }
    const body = document.getText();
    const bugs = (extension.packageJSON as { bugs?: { url?: string } } | undefined)?.bugs?.url ?? ISSUES;
    const { url, inClipboard } = issueUrl(bugs, options.title ?? '', body);
    if (inClipboard) {
        await vscode.env.clipboard.writeText(body);
        void vscode.window.showInformationMessage(t('The report is too long for a link: it is in the clipboard, paste it into the issue.'));
    }
    // The link as a string: VS Code opens a string as it is, while a Uri is decoded and re-encoded with encodeURI, which leaves the
    // body's # (C#) and & as they are and cuts the text there. The extension host takes both (extHostWindow.openUri)
    await vscode.env.openExternal(url as unknown as vscode.Uri);
}
