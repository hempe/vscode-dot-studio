import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { parseJsonc } from '../../core/jsonc';
import { VersionUtils } from '../shared/versionUtils';
import type { ToolScope } from '../../types/dotnetTools';

export { toolCommandLine } from './toolCommandLine';
export type { ToolScope };

/**
 * .NET tools (NuGet packages of type DotnetTool): the repository's, declared in its tool manifest (`.config/dotnet-tools.json`,
 * or `dotnet-tools.json` next to it, which `dotnet new tool-manifest` writes with the .NET 10 SDK), and the user's global ones.
 * No vscode here: the Manage .NET Tools tab, and the features that need a tool (Entity Framework's dotnet-ef, dotnet-svcutil),
 * go through these functions; the questions to the user are in `toolInstallOffer.ts`.
 */


export interface InstalledTool {
    readonly id: string;
    readonly version: string;
    readonly commands: string[];
    readonly scope: ToolScope;
    /** Local tools: the manifest that lists it */
    readonly manifest?: string;
}

export interface ProcessResult {
    readonly code: number;
    readonly output: string;
}

/** Runs `dotnet` with these arguments in `cwd`; never rejects */
export type ToolRunner = (args: string[], cwd: string) => Promise<ProcessResult>;

/** Runs a process without a shell, collecting stdout and stderr; never rejects */
export function runProcess(file: string, args: string[], cwd: string, env: Record<string, string> = {}): Promise<ProcessResult> {
    return new Promise(resolve => {
        execFile(file, args, { cwd, env: { ...process.env, ...env }, timeout: 300000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
            const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : 1) : 0;
            resolve({ code, output: `${stdout}${stderr}${error && !stdout && !stderr ? error.message : ''}` });
        });
    });
}

export const runDotnet: ToolRunner = (args, cwd) => runProcess('dotnet', args, cwd, { DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1' });

const MANIFEST_NAMES = [path.join('.config', 'dotnet-tools.json'), 'dotnet-tools.json'];

function readManifest(file: string): { isRoot?: boolean; tools?: Record<string, { version?: string; commands?: string[] }> } | undefined {
    try {
        const { value, errors } = parseJsonc(fs.readFileSync(file, 'utf8'));
        return errors.length === 0 && value && typeof value === 'object' ? value : undefined;
    } catch {
        return undefined;
    }
}

/**
 * The tool manifests the CLI reads from `startDir`, nearest first: in each folder upwards `.config/dotnet-tools.json` and
 * `dotnet-tools.json`, until one marked `"isRoot": true`
 */
export function findToolManifests(startDir: string): string[] {
    const found: string[] = [];
    let dir = path.resolve(startDir);
    for (; ;) {
        for (const name of MANIFEST_NAMES) {
            const file = path.join(dir, name);
            if (fs.existsSync(file)) {
                found.push(file);
                if (readManifest(file)?.isRoot) {
                    return found;
                }
            }
        }
        const parent = path.dirname(dir);
        if (parent === dir) {
            return found;
        }
        dir = parent;
    }
}

/** The tools the manifests list (nearest first): a tool in two manifests is the nearer one's, as for the CLI */
export function localToolsFromManifests(manifests: readonly string[]): InstalledTool[] {
    const tools = new Map<string, InstalledTool>();
    for (const manifest of manifests) {
        for (const [id, entry] of Object.entries(readManifest(manifest)?.tools ?? {})) {
            if (!tools.has(id.toLowerCase()) && typeof entry?.version === 'string') {
                tools.set(id.toLowerCase(), { id, version: entry.version, commands: Array.isArray(entry.commands) ? entry.commands.filter(c => typeof c === 'string') : [], scope: 'local', manifest });
            }
        }
    }
    return [...tools.values()];
}

/**
 * The global tools from `dotnet tool list -g`: its JSON (`--format json`, SDK 9 and later) or the table of older SDKs
 * (columns found from the header line; several commands are separated by commas)
 */
export function globalToolsFromList(output: string): InstalledTool[] {
    const jsonLine = output.split(/\r?\n/).find(line => line.trimStart().startsWith('{'));
    if (jsonLine) {
        try {
            const data = JSON.parse(jsonLine).data;
            return Array.isArray(data) ? data.map((entry: { packageId: string; version: string; commands?: string[] }) =>
                ({ id: entry.packageId, version: entry.version, commands: entry.commands ?? [], scope: 'global' as const })) : [];
        } catch {
            return [];
        }
    }
    const lines = output.split(/\r?\n/);
    const separator = lines.findIndex(line => /^-{5,}\s*$/.test(line));
    if (separator < 1) {
        return [];
    }
    return lines.slice(separator + 1).filter(line => line.trim()).map(line => {
        const [id, version, ...rest] = line.trim().split(/\s{2,}/);
        return { id, version, commands: (rest[0] ?? '').split(',').map(c => c.trim()).filter(Boolean), scope: 'global' as const };
    }).filter(tool => tool.id && tool.version);
}

export interface RestoreCheck {
    /** Where the CLI keeps its tool cache (`.dotnet/toolResolverCache` under it): DOTNET_CLI_HOME, else the home folder */
    readonly cliHome: string;
    /** The NuGet global packages folder */
    readonly packagesFolder: string;
}

export function defaultRestoreCheck(): RestoreCheck {
    const home = process.env.DOTNET_CLI_HOME || os.homedir();
    return { cliHome: home, packagesFolder: process.env.NUGET_PACKAGES || path.join(os.homedir(), '.nuget', 'packages') };
}

/**
 * Whether `dotnet tool restore` brought this version of a local tool to the machine: the CLI's tool cache knows it (and
 * its executable is there), or its package is in the NuGet packages folder. After a clone it is neither.
 */
export function isToolRestored(id: string, version: string, check: RestoreCheck = defaultRestoreCheck()): boolean {
    const lowerId = id.toLowerCase();
    const lowerVersion = version.toLowerCase();
    try {
        const cached = JSON.parse(fs.readFileSync(path.join(check.cliHome, '.dotnet', 'toolResolverCache', '1', lowerId), 'utf8'));
        if (Array.isArray(cached) && cached.some(entry => String(entry?.Version).toLowerCase() === lowerVersion
            && typeof entry.PathToExecutable === 'string' && fs.existsSync(entry.PathToExecutable))) {
            return true;
        }
    } catch {
        // No cache entry for the tool
    }
    return fs.existsSync(path.join(check.packagesFolder, lowerId, lowerVersion));
}

/** The command names of a tool package, from the `DotnetToolSettings.xml` in it */
export function parseToolSettingsCommands(xml: string): string[] {
    return [...xml.matchAll(/<Command\b[^>]*\bName\s*=\s*(["'])(.*?)\1/g)].map(match => match[2]);
}

export async function listGlobalTools(cwd: string, run: ToolRunner = runDotnet): Promise<InstalledTool[]> {
    const json = await run(['tool', 'list', '--global', '--format', 'json'], cwd);
    // The .NET 8 SDK has no --format
    return globalToolsFromList(json.code === 0 ? json.output : (await run(['tool', 'list', '--global'], cwd)).output);
}

export interface FoundTool extends InstalledTool {
    /** Local tools: restored on this machine (global ones always are) */
    readonly restored: boolean;
}

/** A tool by package id: the repository's (from `cwd` upwards) first, as the CLI runs it, else the global one */
export async function findTool(id: string, cwd: string, options: { run?: ToolRunner; restored?: RestoreCheck } = {}): Promise<FoundTool | undefined> {
    const same = (tool: InstalledTool) => tool.id.toLowerCase() === id.toLowerCase();
    const local = localToolsFromManifests(findToolManifests(cwd)).find(same);
    if (local) {
        return { ...local, restored: isToolRestored(local.id, local.version, options.restored) };
    }
    const global = (await listGlobalTools(cwd, options.run)).find(same);
    return global ? { ...global, restored: true } : undefined;
}

export interface ToolChange {
    /** Where the CLI runs: the solution's folder, from which it finds the manifest */
    readonly cwd: string;
    readonly run?: ToolRunner;
    /** A specific version (else the newest stable one) */
    readonly version?: string;
}

/**
 * Installs a tool for the repository (into the manifest found from `cwd`; when there is none, `dotnet new tool-manifest`
 * creates one in `manifestDir`, the repository's folder) or globally
 */
export async function installTool(id: string, scope: ToolScope, options: ToolChange & { readonly manifestDir: string }): Promise<ProcessResult> {
    const run = options.run ?? runDotnet;
    if (scope === 'local' && findToolManifests(options.cwd).length === 0) {
        const created = await run(['new', 'tool-manifest'], options.manifestDir);
        if (created.code !== 0) {
            return created;
        }
    }
    return run(['tool', 'install', id, ...(scope === 'global' ? ['--global'] : []), ...(options.version ? ['--version', options.version] : [])], options.cwd);
}

/**
 * Updates a tool to the newest version or to `version`; to an older version it is uninstalled and installed again (the .NET 8
 * SDK has no `--allow-downgrade`)
 */
export async function updateTool(id: string, scope: ToolScope, options: ToolChange & { readonly from: string }): Promise<ProcessResult> {
    const run = options.run ?? runDotnet;
    const global = scope === 'global' ? ['--global'] : [];
    // VersionUtils.compare sorts descending: positive when `version` is the lower one
    if (options.version && VersionUtils.compare(options.version, options.from) > 0) {
        const removed = await run(['tool', 'uninstall', id, ...global], options.cwd);
        if (removed.code !== 0) {
            return removed;
        }
        const installed = await run(['tool', 'install', id, ...global, '--version', options.version], options.cwd);
        if (installed.code !== 0) {
            // Not on the feed, or the feed is down: put the old version back, else the tool (and its manifest entry) is gone
            const restored = await run(['tool', 'install', id, ...global, '--version', options.from], options.cwd);
            return { code: installed.code, output: `${removed.output}${installed.output}${restored.output}` };
        }
        return { code: installed.code, output: `${removed.output}${installed.output}` };
    }
    return run(['tool', 'update', id, ...global, ...(options.version ? ['--version', options.version] : [])], options.cwd);
}

export function uninstallTool(id: string, scope: ToolScope, options: { readonly cwd: string; readonly run?: ToolRunner }): Promise<ProcessResult> {
    return (options.run ?? runDotnet)(['tool', 'uninstall', id, ...(scope === 'global' ? ['--global'] : [])], options.cwd);
}

/** `dotnet tool restore`: the tools of the manifest found from `cwd` */
export function restoreTools(cwd: string, run: ToolRunner = runDotnet): Promise<ProcessResult> {
    return run(['tool', 'restore'], cwd);
}
