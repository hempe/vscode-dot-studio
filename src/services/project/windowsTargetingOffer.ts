import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { t } from '../../core/i18n';
import { logger } from '../../core/logger';
import { BACKGROUND_MSBUILD_ARGS } from '../build/buildOptions';
import { parseMsbuildJson } from './items/projectItems';
import {
    addEnableWindowsTargeting, mayTargetWindows, needsWindowsTargeting, projectName, projectsInDiagnostics, WindowsTargetingProperties,
} from './windowsTargeting';

const log = logger('WindowsTargeting');
const execFileAsync = promisify(execFile);
const DECLINED_KEY = 'shinobi.windowsTargeting.declined';

/** `dotnet msbuild -getProperty` of what tells whether the project needs EnableWindowsTargeting (props files included) */
async function evaluateProject(projectPath: string): Promise<WindowsTargetingProperties | undefined> {
    const { stdout } = await execFileAsync('dotnet', ['msbuild', projectPath, '-nologo',
        '-getProperty:TargetFramework,TargetFrameworks,EnableWindowsTargeting', ...BACKGROUND_MSBUILD_ARGS],
    { cwd: path.dirname(projectPath), timeout: 60000 });
    return parseMsbuildJson(stdout)?.Properties;
}

export interface WindowsTargetingDeps {
    readonly platform: NodeJS.Platform;
    readonly state: Pick<vscode.Memento, 'get' | 'update'>;
    readFile(file: string): Promise<string>;
    writeFile(file: string, text: string): Promise<void>;
    evaluate(projectPath: string): Promise<WindowsTargetingProperties | undefined>;
    ask(message: string, ...buttons: string[]): Promise<string | undefined>;
    notify(message: string): void;
    notifyError(message: string): void;
}

export function vscodeWindowsTargetingDeps(state: vscode.Memento): WindowsTargetingDeps {
    return {
        platform: process.platform,
        state,
        readFile: file => fs.promises.readFile(file, 'utf8'),
        writeFile: (file, text) => fs.promises.writeFile(file, text, 'utf8'),
        evaluate: evaluateProject,
        ask: (message, ...buttons) => Promise.resolve(vscode.window.showWarningMessage(message, ...buttons)),
        notify: message => void vscode.window.showInformationMessage(message),
        notifyError: message => void vscode.window.showErrorMessage(message),
    };
}

/**
 * On Linux and macOS: says which projects target Windows without EnableWindowsTargeting (their restore and build fail with NETSDK1100)
 * and offers to add it to their project files. Asked when a solution opens (projects whose file mentions Windows are evaluated by
 * MSBuild, so EnableWindowsTargeting in Directory.Build.props counts) and when a build reports NETSDK1100 (the Error List), once per
 * project and session; "Don't Ask Again" is kept per workspace. Never on Windows, where the SDK builds them without it.
 */
export class WindowsTargetingOffer {
    /** Projects asked about (or being checked) in this session */
    private readonly handled = new Set<string>();
    /** Projects MSBuild evaluated without the need, in this session (a build's NETSDK1100 does not ask MSBuild about them again) */
    private readonly fine = new Set<string>();

    constructor(private readonly deps: WindowsTargetingDeps) { }

    private get active(): boolean {
        return this.deps.platform !== 'win32';
    }

    private declined(): string[] {
        return this.deps.state.get<string[]>(DECLINED_KEY, []) ?? [];
    }

    /** The solution's projects (opened, or a project added): those whose file mentions Windows and that need EnableWindowsTargeting */
    async checkProjects(projectPaths: readonly string[]): Promise<void> {
        if (!this.active) {
            return;
        }
        await this.offer(await this.needing(projectPaths, true));
    }

    /**
     * The diagnostics changed: a build reported NETSDK1100. VS Code keeps one problem per place of a build's output, and the SDK reports
     * NETSDK1100 for every project at the same line of its targets file, so the Error List names one project only: the solution's other
     * projects are asked of MSBuild too (also those whose file does not mention Windows: their framework can come from a props file),
     * once per session
     */
    async diagnosticsChanged(entries: ReadonlyArray<readonly [unknown, readonly vscode.Diagnostic[]]>, solutionProjects: readonly string[] = []): Promise<void> {
        const named = projectsInDiagnostics(entries);
        if (!this.active || named.length === 0) {
            return;
        }
        const declined = this.declined();
        const fresh = named.filter(project => !this.handled.has(project) && !declined.includes(project));
        fresh.forEach(project => this.handled.add(project));
        const others = await this.needing(solutionProjects.filter(project => !named.includes(project)), false);
        fresh.forEach(project => this.handled.delete(project));
        await this.offer([...fresh, ...others]);
    }

    /** Of the projects not asked about yet: those that need EnableWindowsTargeting; `textFirst`: only those whose file mentions Windows */
    private async needing(projectPaths: readonly string[], textFirst: boolean): Promise<string[]> {
        const declined = this.declined();
        const candidates = projectPaths.filter(project => /\.(cs|vb|fs)proj$/i.test(project) && !this.handled.has(project)
            && !declined.includes(project) && (textFirst || !this.fine.has(project)));
        log.debug(`Checking ${candidates.length} projects for Windows targets`);
        const needing: string[] = [];
        for (const project of candidates) {
            this.handled.add(project);
            try {
                if (textFirst && !mayTargetWindows(await this.deps.readFile(project))) {
                    this.handled.delete(project);
                    continue;
                }
                const properties = await this.deps.evaluate(project);
                if (properties && needsWindowsTargeting(properties)) {
                    needing.push(project);
                    continue;
                }
                this.fine.add(project);
            } catch (error) {
                log.warn(`Could not check whether ${project} targets Windows:`, error);
            }
            this.handled.delete(project);
        }
        return needing;
    }

    private async offer(projects: readonly string[]): Promise<void> {
        if (projects.length === 0) {
            return;
        }
        projects.forEach(project => this.handled.add(project));
        const names = projects.map(projectName).join(', ');
        log.info(`Without EnableWindowsTargeting: ${projects.join(', ')}`);
        const enable = t('Enable Windows Targeting');
        const notNow = t('Not Now');
        const never = t("Don't Ask Again");
        const message = projects.length === 1
            ? t('{0} targets Windows: on Linux and macOS the .NET SDK restores and builds it only with EnableWindowsTargeting (else NETSDK1100). Enable Windows Targeting adds it to the project file; the project then builds here, but its app still runs only on Windows.', names)
            : t('{0} target Windows: on Linux and macOS the .NET SDK restores and builds them only with EnableWindowsTargeting (else NETSDK1100). Enable Windows Targeting adds it to their project files; the projects then build here, but their apps still run only on Windows.', names);
        const choice = await this.deps.ask(message, enable, notNow, never);
        if (choice === never) {
            await this.deps.state.update(DECLINED_KEY, [...new Set([...this.declined(), ...projects])]);
        } else if (choice === enable) {
            await this.enable(projects);
        }
    }

    /** Adds EnableWindowsTargeting to each project file */
    async enable(projects: readonly string[]): Promise<void> {
        const done: string[] = [];
        for (const project of projects) {
            try {
                const before = await this.deps.readFile(project);
                const after = addEnableWindowsTargeting(before);
                if (after !== before) {
                    await this.deps.writeFile(project, after);
                }
                done.push(project);
                log.info(`EnableWindowsTargeting added to ${project}`);
            } catch (error) {
                log.error(`Could not add EnableWindowsTargeting to ${project}:`, error);
                this.deps.notifyError(t('Could not add EnableWindowsTargeting to {0}: {1}', projectName(project), error instanceof Error ? error.message : String(error)));
            }
        }
        if (done.length > 0) {
            this.deps.notify(t('EnableWindowsTargeting added to {0}. Build or restore again; the app still runs only on Windows.', done.map(projectName).join(', ')));
        }
    }
}
