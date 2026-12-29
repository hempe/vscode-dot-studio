import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { FileStamp, isRestoreOutput, restoreOutputStamps, ScannedProject, scanOutputs, scanProjectClosure, stampOf } from './projectInputs';

/**
 * The fast up-to-date check (#162): whether a `dotnet build` would find nothing to do, decided from file sizes and times instead of
 * MSBuild. A build's inputs are recorded just before it starts and its outputs once it succeeded (a "stamp"); the next build with the
 * same arguments is skipped while every input and output still is as recorded. Pure, no `vscode`.
 */

/** What a build builds and what it reads besides its projects */
export interface BuildScan {
    readonly projects: readonly ScannedProject[];
    /** The solution file of a solution build; the SDKs installed beside `dotnet` (a new SDK may be picked up) */
    readonly extra: readonly FileStamp[];
    /** Set: the check cannot follow the build (a solution filter, a project of another kind) */
    readonly unsure?: string;
}

/** A project as a successful build left it: hashes of its inputs (names, sizes and times), of their names only, and of its outputs */
export interface RecordedProject {
    readonly inputs: string;
    readonly names: string;
    readonly outputs: string;
}

/** A successful build: when it started, what it read and what it wrote */
export interface Stamp {
    /** Time (ms since 1970) just before the inputs were read */
    readonly start: number;
    /** Time the stamp was recorded (after the build): the restore output is read then (stamps of older versions have none) */
    readonly ended?: number;
    readonly extra: string;
    readonly projects: Readonly<Record<string, RecordedProject>>;
}

export interface Verdict {
    readonly upToDate: boolean;
    /** One line per project (or for the whole build) saying why, as Visual Studio's build output does */
    readonly lines: readonly string[];
}

const hash = (lines: readonly string[]) => createHash('sha1').update(lines.join('\n')).digest('hex');
const stampLine = (file: FileStamp) => `${file.path}\0${file.size}\0${file.mtimeMs}`;
export const hashFiles = (files: readonly FileStamp[]) => hash(files.map(stampLine));
const hashNames = (files: readonly FileStamp[]) => hash(files.filter(file => file.size >= 0).map(file => file.path));

/** The project's name as the build output shows it */
const projectName = (projectPath: string) => path.basename(projectPath, path.extname(projectPath));

/** The SDK folders beside the `dotnet` on PATH: installing or removing an SDK can change which one builds */
export async function sdkStamp(envPath: string | undefined = process.env.PATH, platform: NodeJS.Platform = process.platform): Promise<FileStamp> {
    const executable = platform === 'win32' ? 'dotnet.exe' : 'dotnet';
    for (const dir of (envPath ?? '').split(path.delimiter).filter(Boolean)) {
        const candidate = path.join(dir, executable);
        try {
            const real = await fs.promises.realpath(candidate);
            const sdkDir = path.join(path.dirname(real), 'sdk');
            const names = (await fs.promises.readdir(sdkDir)).sort();
            return { path: `${sdkDir}:${names.join(',')}`, size: names.length, mtimeMs: 0 };
        } catch {
            continue;
        }
    }
    return { path: 'no dotnet on PATH', size: -1, mtimeMs: 0 };
}

/**
 * Reads what a build of `target` (a project, or a solution with `solutionProjects`, its loaded projects) depends on now. A solution
 * filter or a solution whose projects are unknown cannot be checked.
 */
export async function scanBuild(target: string, solutionProjects?: readonly string[], sdk: Promise<FileStamp> = sdkStamp()): Promise<BuildScan> {
    const isSolution = /\.(sln|slnx|slnf)$/i.test(target);
    if (/\.slnf$/i.test(target)) {
        return { projects: [], extra: [], unsure: 'a solution filter (unloaded projects) is built' };
    }
    if (isSolution && !solutionProjects) {
        return { projects: [], extra: [], unsure: `the projects of ${path.basename(target)} are not known` };
    }
    const roots = isSolution ? solutionProjects as readonly string[] : [target];
    const [projects, sdkFile, solutionFile] = await Promise.all([
        scanProjectClosure(roots),
        sdk,
        isSolution ? stampOf(target) : Promise.resolve(undefined),
    ]);
    return { projects, extra: solutionFile ? [solutionFile, sdkFile] : [sdkFile] };
}

/**
 * What to record once the build that started with `before` succeeded; its outputs are read now, and so is its restore output: `dotnet
 * build` restores first, and a restore that was not a no-op for it (on Windows CI the command line's restore before was not) rewrote
 * obj/project.assets.json during the build. Visual Studio's check does not count that either (it compares inputs with the outputs' times).
 */
export async function recordStamp(before: BuildScan, start: number, ended: number = Date.now(), outputsOf: (projectPath: string) => Promise<FileStamp[]> = scanOutputs,
    restoreOutputOf: (projectPath: string) => Promise<FileStamp[]> = restoreOutputStamps): Promise<Stamp | undefined> {
    if (before.unsure || before.projects.some(project => project.unsure)) {
        return undefined;
    }
    const projects: Record<string, RecordedProject> = {};
    for (const project of before.projects) {
        const projectDir = path.dirname(project.projectPath);
        const inputs = [...project.inputs.filter(file => !isRestoreOutput(file.path, projectDir)), ...await restoreOutputOf(project.projectPath)]
            .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
        projects[project.projectPath] = { inputs: hashFiles(inputs), names: hashNames(inputs), outputs: hashFiles(await outputsOf(project.projectPath)) };
    }
    return { start, ended, extra: hashFiles(before.extra), projects };
}

/** Why a project's inputs differ from the stamp's: a file changed since the build started, or the set of files changed */
function inputChange(project: ScannedProject, recorded: RecordedProject, start: number, ended = start): string | undefined {
    if (hashFiles(project.inputs) === recorded.inputs) {
        return undefined;
    }
    const dir = path.dirname(project.projectPath);
    const newer = project.inputs.find(file => file.size >= 0 && file.mtimeMs > (isRestoreOutput(file.path, dir) ? ended : start));
    const shown = (file: string) => file.startsWith(dir + path.sep) ? path.relative(dir, file) : file;
    if (newer) {
        return `${shown(newer.path)} changed`;
    }
    return hashNames(project.inputs) !== recorded.names ? 'files were added, removed or renamed' : 'a file changed (an older time than the last build)';
}

/** Whether the build `now` reads is the one `stamp` recorded (undefined: none succeeded with these arguments) */
export function verdict(stamp: Stamp | undefined, now: BuildScan): Verdict {
    if (now.unsure) {
        return { upToDate: false, lines: [`The build cannot be checked: ${now.unsure}`] };
    }
    const lines: string[] = [];
    let upToDate = true;
    const notUpToDate = (line: string) => {
        upToDate = false;
        lines.push(line);
    };
    if (!stamp) {
        notUpToDate('No successful build with these settings is known yet');
    } else if (hashFiles(now.extra) !== stamp.extra) {
        const newer = now.extra.find(file => file.mtimeMs > stamp.start);
        notUpToDate(newer ? `${path.basename(newer.path)} changed` : 'The installed .NET SDKs changed');
    }
    for (const project of now.projects) {
        const name = projectName(project.projectPath);
        const recorded = stamp?.projects[project.projectPath];
        if (project.unsure) {
            notUpToDate(`${name} cannot be checked: ${project.unsure}`);
        } else if (!stamp) {
            continue;
        } else if (!recorded) {
            notUpToDate(`${name} is not up to date: it was not part of the last build`);
        } else {
            const change = inputChange(project, recorded, stamp.start, stamp.ended);
            if (change) {
                notUpToDate(`${name} is not up to date: ${change}`);
            } else if (hashFiles(project.outputs) !== recorded.outputs) {
                notUpToDate(`${name} is not up to date: its output in bin changed`);
            } else {
                lines.push(`${name} is up to date`);
            }
        }
    }
    return { upToDate, lines };
}

/** A `dotnet build` the check can follow: what it builds and the key its stamp is kept under */
export interface DotnetBuild {
    /** The project or solution (absolute) */
    readonly target: string;
    /** Everything that makes two builds the same build: folder, arguments, environment */
    readonly key: string;
}

/**
 * The build a process task runs (`dotnet build <target> ...`), from its command, arguments and options; undefined for anything else, a
 * rebuild (`--no-incremental`), or arguments with variables other than `${workspaceFolder}`. `folder`: the task's workspace folder, also
 * its working folder when it names none (VS Code gives a task of tasks.json `${workspaceFolder}` then).
 */
export function dotnetBuildOf(command: unknown, args: unknown, options: { cwd?: unknown; env?: unknown } | undefined, folder: string | undefined): DotnetBuild | undefined {
    if (command !== 'dotnet' || !Array.isArray(args) || !args.every(arg => typeof arg === 'string')) {
        return undefined;
    }
    const substitute = (value: string) => folder ? value.replace(/\$\{(workspaceFolder|workspaceRoot)\}/g, folder) : value;
    const strings = (args as string[]).map(substitute);
    if (strings[0] !== 'build' || !strings[1] || strings[1].startsWith('-') || strings.includes('--no-incremental') || strings.some(arg => arg.includes('${'))) {
        return undefined;
    }
    const cwd = typeof options?.cwd === 'string' ? substitute(options.cwd) : folder;
    if (!cwd || cwd.includes('${')) {
        return undefined;
    }
    // No environment and an empty one are the same build
    const env = options?.env && typeof options.env === 'object' && Object.keys(options.env).length > 0 ? options.env : null;
    return { target: path.resolve(cwd, strings[1]), key: JSON.stringify({ cwd: path.resolve(cwd), args: strings, env }) };
}
