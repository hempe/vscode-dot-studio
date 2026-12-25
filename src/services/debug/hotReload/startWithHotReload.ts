import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { logger } from '../../../core/logger';
import { DebugConfigService } from '../debugConfigService';
import { startupState } from '../startupState';
import { refuseToStart } from '../notStartable';
import { activeProjectBuild } from '../../build/activeBuild';
import { platformProperty } from '../../build/configurationManager/configurationManager';
import { checkDevCertificateBeforeStart } from '../devCert/devCertCheck';
import { SolutionService } from '../../solution/solutionService';
import { UnloadedProjects } from '../../solution/unloadedProjects';
import { hotReloadArgs, hotReloadTerminalName } from './hotReloadCommand';
import { watchShell } from './watchShell';
import { isAddedFileCrash, readWatchEnd } from './watchEnd';
import { isNetFrameworkTarget } from '../../../parsers/targetFrameworks';
import { t } from '../../../core/i18n';

const log = logger('HotReload');

/** How long a restart waits for the previous `dotnet watch` terminal to close (its app frees the port) */
const CLOSE_TIMEOUT = 5000;

/** How often a run's folder is looked at for its end (#152) */
export const END_POLL_INTERVAL = 1000;

/** How many more looks the copy of stderr gets after the exit code is there (sh's tee may still be writing its last bytes) */
const END_EXTRA_LOOKS = 2;

/**
 * "Start with dotnet watch (Hot Reload)": runs the project with `dotnet watch run` in a terminal named "<project> (watch)", without
 * the debugger. Edits are applied to the running app; edits it cannot apply restart it. Starting it again for the same
 * project restarts it; closing the terminal (or Ctrl+C in it) stops it. When dotnet watch fails, its terminal stays with the output (#66);
 * when it crashed on a new static file (wwwroot, scoped CSS), a notification says so and offers to start it again (#152).
 *
 * No debugger, on purpose: with netcoredbg (the debugger of the open-source C# extension) attached to the app
 * dotnet watch starts, the runtime refuses the update ("Assembly updates cannot be applied while a debugger is
 * attached") and dotnet watch stops applying changes to that process, also after the debugger detaches. Checked with
 * SDK 10.0.111 and netcoredbg 3.2.0-1, see docs/run-and-debug.md.
 *
 * Without a project (command palette) it runs the startup project, or asks for a project that can be started.
 */
export async function startWithHotReload(projectPath?: string): Promise<void> {
    const target = projectPath ?? await pickProject();
    if (!target) {
        return;
    }
    const projectName = path.basename(target, path.extname(target));

    const framework = await DebugConfigService.startFramework(target);
    if (isNetFrameworkTarget(framework)) {
        vscode.window.showWarningMessage(
            t('{0} targets .NET Framework ({1}), which dotnet watch cannot hot reload. Use Start Without Debugging instead.', projectName, framework));
        return;
    }
    await startUnderWatch(target, framework);
}

/**
 * Start Without Debugging (Ctrl+F5, the toolbar, a project's Debug menu) with `shinobi.debug.hotReloadOnStartWithoutDebugging` on
 * (#98): Visual Studio's Hot Reload for runs without the debugger. The project runs under `dotnet watch` as Start with dotnet watch
 * runs it. False when dotnet watch cannot run it (.NET Framework): the caller then starts it as usual, as Visual Studio runs such an
 * app without Hot Reload. A class library gets Visual Studio's message (true: nothing more to start).
 */
export async function startWithoutDebuggingUnderWatch(projectPath: string): Promise<boolean> {
    if (refuseToStart(projectPath)) {
        return true;
    }
    const framework = await DebugConfigService.startFramework(projectPath);
    if (isNetFrameworkTarget(framework)) {
        log.info(`${projectPath} targets .NET Framework (${framework}): started without dotnet watch`);
        return false;
    }
    await startUnderWatch(projectPath, framework);
    return true;
}

async function startUnderWatch(target: string, framework: string | null): Promise<void> {
    const profile = DebugConfigService.startLaunchProfile(target);
    checkDevCertificateBeforeStart([profile]);

    const { configuration, platform } = activeProjectBuild(target);
    const args = hotReloadArgs({
        projectPath: target,
        // dotnet watch runs the project (`dotnet run`), which has no Executable profiles: its own default profile then
        launchProfile: profile?.executable ? undefined : profile?.name,
        configuration,
        framework,
        properties: platformProperty(platform),
    });

    await runWatch(target, args);
}

/**
 * Runs `dotnet <args>` in the project's "(watch)" terminal (a previous one is closed first) and looks out for how it ends: when dotnet
 * watch crashed on a new static file (a known bug of the .NET SDK, #152) a notification says so and offers to start the same
 * run again. Any other end says nothing more than the terminal does; a stop (Ctrl+C, the terminal closed) leaves no end to read.
 */
async function runWatch(target: string, args: string[]): Promise<void> {
    const projectName = path.basename(target, path.extname(target));
    const name = hotReloadTerminalName(target);
    await closeTerminals(name);
    log.info(`Starting ${projectName} with Hot Reload: dotnet ${args.join(' ')}`);
    // The run's folder: the script writes the exit code and a copy of dotnet watch's error output there
    const runFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'shinobi-watch-'));
    // Through the system's shell (not `shellPath: 'dotnet'`): it keeps dotnet watch's output when dotnet watch fails (#66)
    const shell = watchShell(process.platform, 'dotnet', args, t('dotnet watch exited with code {0}. Press any key to close the terminal.'), runFolder);
    const terminal = vscode.window.createTerminal({
        name,
        shellPath: shell.shellPath,
        shellArgs: shell.shellArgs,
        cwd: path.dirname(target),
        iconPath: new vscode.ThemeIcon('flame'),
    });
    terminal.show();
    watchForEnd(terminal, runFolder, projectName, () => runWatch(target, args));
}

/** Looks at the run's folder until the run has ended (or its terminal is closed); removes the folder with the terminal */
function watchForEnd(terminal: vscode.Terminal, runFolder: string, projectName: string, startAgain: () => Promise<void>): void {
    let extraLooks = END_EXTRA_LOOKS;
    let looking = true;
    const look = () => {
        const end = readWatchEnd(runFolder);
        if (!end) {
            return;
        }
        const crashed = isAddedFileCrash(end.stderr);
        if (!crashed && extraLooks-- > 0) {
            return;
        }
        stopLooking();
        log.info(`dotnet watch of ${projectName} ended with code ${end.code}${crashed ? ': its crash on a new static file (dotnet/sdk#55335)' : ''}`);
        if (crashed) {
            void offerStartAgain(projectName, startAgain);
        }
    };
    const timer = setInterval(look, END_POLL_INTERVAL);
    const stopLooking = () => {
        looking = false;
        clearInterval(timer);
    };
    const closed = vscode.window.onDidCloseTerminal(closedTerminal => {
        if (closedTerminal !== terminal) {
            return;
        }
        // A key closes the terminal right after the end: one last look
        if (looking) {
            extraLooks = 0;
            look();
            stopLooking();
        }
        closed.dispose();
        fs.rmSync(runFolder, { recursive: true, force: true });
    });
}

/** The notification of dotnet watch's crash on a new static file (wwwroot, scoped CSS), with Start Again (#152) */
async function offerStartAgain(projectName: string, startAgain: () => Promise<void>): Promise<void> {
    const again = t('Start Again');
    const choice = await vscode.window.showWarningMessage(
        t('dotnet watch of {0} ended: a new static file (in wwwroot, or a new .css next to a page or component) made it crash. This is a known bug of the .NET SDK (dotnet/sdk#55335); starting it again picks up the new file.', projectName),
        again);
    if (choice === again) {
        await startAgain();
    }
}

/** Closes the terminals of a previous run and waits (bounded) until they are gone */
async function closeTerminals(name: string): Promise<void> {
    const previous = vscode.window.terminals.filter(terminal => terminal.name === name);
    if (previous.length === 0) {
        return;
    }
    const open = new Set<vscode.Terminal>(previous);
    await new Promise<void>(resolve => {
        const timer = setTimeout(done, CLOSE_TIMEOUT);
        const listener = vscode.window.onDidCloseTerminal(terminal => {
            open.delete(terminal);
            if (open.size === 0) {
                done();
            }
        });
        function done() {
            clearTimeout(timer);
            listener.dispose();
            resolve();
        }
        previous.forEach(terminal => terminal.dispose());
    });
}

/** The startup project, else the user's choice among the loaded projects that can be started */
async function pickProject(): Promise<string | undefined> {
    const startup = startupState.project();
    if (startup) {
        // A class library as startup project: Visual Studio's message, as for F5 (#135)
        return refuseToStart(startup) ? undefined : startup;
    }
    const solution = SolutionService.getActiveSolution();
    const projects = solution
        ? Array.from(solution.projects.values())
            .filter(project => project.isExecutable && !UnloadedProjects.isUnloaded(solution.solutionPath, project.projectPath))
            .sort((a, b) => a.name.localeCompare(b.name))
        : [];
    if (projects.length === 0) {
        vscode.window.showInformationMessage(t('There is no project to start. Open a solution with a project that can be started.'));
        return undefined;
    }
    const picked = await vscode.window.showQuickPick(
        projects.map(project => ({ label: project.name, description: path.dirname(project.projectPath), projectPath: project.projectPath })),
        { placeHolder: t('Project to start with dotnet watch') });
    return picked?.projectPath;
}
