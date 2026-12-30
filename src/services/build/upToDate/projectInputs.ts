import * as fs from 'fs';
import * as path from 'path';

/**
 * What a project's build reads, found without MSBuild, for the fast up-to-date check (Visual Studio's, #162). Pure, no `vscode`.
 *
 * MSBuild knows the inputs exactly, but asking it costs an evaluation (about a second per project), as much as the no-op build the check
 * saves. So the check takes a superset that a directory listing gives: every file under the project folder (what the SDK's default
 * globs reach, and more), the `Directory.Build.*`, `Directory.Packages.props`, `global.json` and `NuGet.config` files of every folder
 * above, the files the project file and those import, items outside the project folder, the restore output in `obj/` and the projects
 * it references, the same way. When the project uses something a listing cannot follow (a property in an import or item path, a custom
 * output folder), the project "cannot be checked" and is built: correctness beats speed.
 */

/** A file as the check compares it: size and modification time; `size` -1 for a file that does not exist */
export interface FileStamp {
    readonly path: string;
    readonly size: number;
    readonly mtimeMs: number;
}

/** One project's inputs and outputs, or why the check cannot tell */
export interface ScannedProject {
    readonly projectPath: string;
    /** The project's inputs (absolute paths), sorted */
    readonly inputs: readonly FileStamp[];
    /** The output files that matter for a start: under the project's `bin` folder */
    readonly outputs: readonly FileStamp[];
    /** The projects it references (absolute) */
    readonly references: readonly string[];
    /** Set: the check cannot follow this project, it is built */
    readonly unsure?: string;
}

/** Project file extensions the check understands: SDK-style .NET projects (an old-style one works too, its items are files under it) */
const DOTNET_PROJECT = /\.(cs|vb|fs)proj$/i;

/** Files above the project that every build reads when they exist (MSBuild, the SDK, NuGet), compared case-insensitively */
const ANCESTOR_INPUTS = ['directory.build.props', 'directory.build.targets', 'directory.packages.props', 'directory.build.rsp', 'directory.solution.props', 'directory.solution.targets', 'global.json', 'nuget.config'];

/** Folders under the project that hold no inputs: the SDK's default excludes (output folders at the root, `.*` folders, node_modules) */
const SKIPPED_ROOT_FOLDERS = new Set(['bin', 'obj']);
const SKIPPED_FOLDERS = new Set(['node_modules']);

/** Restore output in `obj/`: the package graph and the props/targets NuGet generates */
const RESTORE_OUTPUT = /^(project\.assets\.json|.*\.nuget\.g\.(props|targets))$/i;

/** Output files that a start needs and a build writes; others in `bin` (a log the app writes) don't make the project out of date */
const OUTPUT_FILE = /(\.(dll|exe|pdb|json|config|so|dylib)|^[^.]+)$/i;

/**
 * Files an app writes into its project folder while it runs (F5 starts it there): a SQLite database, a log. The SDK makes them None
 * items that are not copied, which no build reads, so they don't make the project out of date unless an MSBuild file names them (their
 * name, `*.<extension>` or folder: `<None Update="seed.db" CopyToOutputDirectory="..." />`).
 */
const RUNTIME_DATA = /\.(db|db-shm|db-wal|db-journal|sqlite|sqlite3|sqlite-shm|sqlite-wal|log|mdf|ldf)$/i;

/** Whether a file under the project (relative path) is runtime data no MSBuild file of the project names */
export function isRuntimeData(relative: string, msbuildTexts: readonly string[]): boolean {
    const match = RUNTIME_DATA.exec(relative);
    if (!match) {
        return false;
    }
    const parts = relative.toLowerCase().split(/[\\/]/);
    // `*.db`, not `.db`: package names such as Microsoft.Extensions.Logging contain `.log`
    const words = [...parts, `*${match[0].toLowerCase()}`];
    return !msbuildTexts.some(text => words.some(word => text.includes(word)));
}

/** Properties that move the output or the intermediate folder out of `bin`/`obj`, which the check would not see */
const OUTPUT_PROPERTIES = ['BaseOutputPath', 'OutputPath', 'OutDir', 'BaseIntermediateOutputPath', 'IntermediateOutputPath', 'MSBuildProjectExtensionsPath', 'ProjectAssetsFile', 'UseArtifactsOutput', 'ArtifactsPath'];

/** The size and time of a file; size -1 when it does not exist */
export async function stampOf(file: string): Promise<FileStamp> {
    try {
        const stat = await fs.promises.stat(file);
        return { path: file, size: stat.isFile() ? stat.size : -1, mtimeMs: stat.isFile() ? stat.mtimeMs : 0 };
    } catch {
        return { path: file, size: -1, mtimeMs: 0 };
    }
}

/** Every file under `folder` (absolute), skipping `bin`/`obj` at the top, `.*` folders and node_modules; symbolic links are followed once */
async function listFiles(folder: string, root: boolean, seen: Set<string>, into: string[]): Promise<void> {
    let real: string;
    try {
        real = await fs.promises.realpath(folder);
    } catch {
        return;
    }
    if (seen.has(real)) {
        return;
    }
    seen.add(real);
    let entries: fs.Dirent[];
    try {
        entries = await fs.promises.readdir(folder, { withFileTypes: true });
    } catch {
        return;
    }
    await Promise.all(entries.map(async entry => {
        const full = path.join(folder, entry.name);
        let isDirectory = entry.isDirectory();
        if (entry.isSymbolicLink()) {
            isDirectory = await fs.promises.stat(full).then(stat => stat.isDirectory(), () => false);
        }
        if (isDirectory) {
            const lower = entry.name.toLowerCase();
            if (entry.name.startsWith('.') || SKIPPED_FOLDERS.has(lower) || (root && SKIPPED_ROOT_FOLDERS.has(lower))) {
                return;
            }
            await listFiles(full, false, seen, into);
        } else {
            into.push(full);
        }
    }));
}

/** Whether `file` is restore output of the project in `projectDir` (its `obj` folder's package graph and NuGet's props/targets) */
export function isRestoreOutput(file: string, projectDir: string): boolean {
    return path.dirname(file) === path.join(projectDir, 'obj') && RESTORE_OUTPUT.test(path.basename(file));
}

/** The restore output of a project as it is now */
export async function restoreOutputStamps(projectPath: string): Promise<FileStamp[]> {
    return Promise.all((await restoreOutput(path.dirname(projectPath))).sort().map(stampOf));
}

/** The files of the restore output in the project's `obj` folder */
async function restoreOutput(projectDir: string): Promise<string[]> {
    const obj = path.join(projectDir, 'obj');
    const names = await fs.promises.readdir(obj).catch(() => [] as string[]);
    return names.filter(name => RESTORE_OUTPUT.test(name)).map(name => path.join(obj, name));
}

/** The files named like ANCESTOR_INPUTS in `dir` and every folder above it */
async function ancestorInputs(dir: string): Promise<string[]> {
    const found: string[] = [];
    let current = dir;
    for (;;) {
        const names = await fs.promises.readdir(current).catch(() => [] as string[]);
        found.push(...names.filter(name => ANCESTOR_INPUTS.includes(name.toLowerCase())).map(name => path.join(current, name)));
        const parent = path.dirname(current);
        if (parent === current) {
            return found;
        }
        current = parent;
    }
}

/** Every output file of a start under the project's `bin` folder */
async function outputFiles(projectDir: string): Promise<string[]> {
    const files: string[] = [];
    await listFiles(path.join(projectDir, 'bin'), false, new Set(), files);
    return files.filter(file => OUTPUT_FILE.test(path.basename(file)));
}

const attribute = (element: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(element)?.[1];

/** What an MSBuild file names: imports, references, item paths and the output properties it sets */
export interface MsbuildFileFacts {
    /** `<Import Project="...">` values, without the SDK's own imports (`Sdk="..."`) */
    readonly imports: string[];
    /** `<ProjectReference Include="...">` values */
    readonly projectReferences: string[];
    /** Item `Include` values and `HintPath`s that are paths (have a separator) */
    readonly itemPaths: string[];
    /** OUTPUT_PROPERTIES the file sets, with their values */
    readonly outputProperties: Array<{ name: string; value: string }>;
}

/** Reads the facts out of an MSBuild file's text (comments removed); a string scan, not an evaluation */
export function msbuildFileFacts(text: string): MsbuildFileFacts {
    const xml = text.replace(/<!--[\s\S]*?-->/g, '');
    const facts: MsbuildFileFacts = { imports: [], projectReferences: [], itemPaths: [], outputProperties: [] };
    for (const match of xml.matchAll(/<([A-Za-z_][\w.-]*)\b([^>]*)>/g)) {
        const [, element, attributes] = match;
        if (element === 'Import') {
            const project = attribute(attributes, 'Project');
            if (project !== undefined && attribute(attributes, 'Sdk') === undefined) {
                facts.imports.push(project);
            }
            continue;
        }
        const include = attribute(attributes, 'Include');
        if (include === undefined) {
            continue;
        }
        if (element === 'ProjectReference') {
            facts.projectReferences.push(...include.split(';').map(item => item.trim()).filter(Boolean));
        } else if (element !== 'PackageReference' && element !== 'PackageVersion' && element !== 'FrameworkReference') {
            facts.itemPaths.push(...include.split(';').map(item => item.trim()).filter(item => /[\\/]/.test(item) || item.includes('$(')));
        }
    }
    for (const match of xml.matchAll(/<HintPath>\s*([^<]*?)\s*<\/HintPath>/gi)) {
        facts.itemPaths.push(match[1]);
    }
    for (const name of OUTPUT_PROPERTIES) {
        for (const match of xml.matchAll(new RegExp(`<${name}\\b[^>]*>\\s*([^<]*?)\\s*</${name}>`, 'g'))) {
            facts.outputProperties.push({ name, value: match[1] });
        }
    }
    return facts;
}

/**
 * An MSBuild path with the properties the check can resolve: `$(MSBuildThisFileDirectory)` (the file it is in), `$(MSBuildProjectDirectory)`;
 * undefined when another property, an item or a function remains. `base`: the folder a relative path is relative to.
 */
export function resolveMsbuildPath(value: string, base: string, thisFileDir: string, projectDir: string): string | undefined {
    const withSep = (dir: string) => dir.endsWith(path.sep) ? dir : dir + path.sep;
    const replaced = value
        .replace(/\$\(MSBuildThisFileDirectory\)/gi, withSep(thisFileDir))
        .replace(/\$\(MSBuildProjectDirectory\)/gi, projectDir)
        .replace(/\$\(ProjectDir\)/gi, withSep(projectDir));
    if (/[$@%]\(/.test(replaced)) {
        return undefined;
    }
    const native = replaced.replace(/[\\/]/g, path.sep);
    return path.resolve(base, native);
}

/** The `$([MSBuild]::GetPathOfFileAbove('Directory.Build.props', ...))` kind of import: ancestor inputs, which the check reads anyway */
function importsAncestorInput(value: string): boolean {
    const match = /GetPathOfFileAbove\(\s*'?([^',)]+)/i.exec(value) ?? /GetDirectoryNameOfFileAbove\([^,]*,\s*'?([^',)]+)/i.exec(value);
    return !!match && ANCESTOR_INPUTS.includes(match[1].toLowerCase());
}

/** Imports of MSBuild's own toolset (old-style projects import Microsoft.CSharp.targets so): part of the SDK, not of the project */
const TOOLSET_IMPORT = /^\s*\$\((MSBuildToolsPath|MSBuildExtensionsPath|MSBuildExtensionsPath32|MSBuildExtensionsPath64|MSBuildBinPath|VSToolsPath|MSBuildFrameworkToolsPath)\)/i;

/** A folder above or at the first wildcard of a path: what a glob can reach */
function globRoot(pattern: string): string {
    const parts = pattern.split(path.sep);
    const first = parts.findIndex(part => /[*?]/.test(part));
    return first < 0 ? pattern : parts.slice(0, first).join(path.sep) || path.sep;
}

/** An output property's value that keeps the folder under `bin` or `obj` (as old-style projects write `bin\Debug\`) */
function staysInOutputFolders(value: string): boolean {
    if (/^(true|false)$/i.test(value)) {
        return !/^true$/i.test(value);
    }
    return /^(bin|obj)([\\/]|$)/i.test(value) && !value.includes('..') && !/[$@%]\(/.test(value.replace(/\$\((Configuration|Platform|TargetFramework|RuntimeIdentifier)\)/gi, ''));
}

/**
 * Scans one project: its folder, the files above it, its imports (recursively), the items outside its folder, its restore output and its
 * `bin` folder. `unsure` says why the check cannot follow it.
 */
export async function scanProject(projectPath: string): Promise<ScannedProject> {
    const projectDir = path.dirname(projectPath);
    const base: ScannedProject = { projectPath, inputs: [], outputs: [], references: [] };
    if (!DOTNET_PROJECT.test(projectPath)) {
        return { ...base, unsure: 'not a .NET project file' };
    }
    if (!fs.existsSync(projectPath)) {
        return { ...base, unsure: 'the project file does not exist' };
    }

    const files = new Set<string>();
    const references = new Set<string>();
    const folderFiles: string[] = [];
    await listFiles(projectDir, true, new Set(), folderFiles);
    (await restoreOutput(projectDir)).forEach(file => files.add(file));
    const ancestors = await ancestorInputs(projectDir);
    ancestors.forEach(file => files.add(file));

    // The project file and every MSBuild file it reads: their imports, items and references
    const pending = [projectPath, ...ancestors.filter(file => /\.(props|targets)$/i.test(file))];
    const read = new Set<string>();
    const texts: string[] = [];
    let unsure: string | undefined;
    while (pending.length > 0 && !unsure) {
        const file = pending.pop() as string;
        if (read.has(file)) {
            continue;
        }
        read.add(file);
        let text: string;
        try {
            text = await fs.promises.readFile(file, 'utf8');
        } catch {
            continue;
        }
        texts.push(text.toLowerCase());
        const facts = msbuildFileFacts(text);
        const fileDir = path.dirname(file);
        const name = path.basename(file);
        const output = facts.outputProperties.find(property => !staysInOutputFolders(property.value));
        if (output) {
            unsure = `${name} sets ${output.name} (an output folder the check does not follow)`;
            break;
        }
        for (const value of facts.imports) {
            const resolved = resolveMsbuildPath(value, fileDir, fileDir, projectDir);
            if (resolved === undefined) {
                if (importsAncestorInput(value) || TOOLSET_IMPORT.test(value)) {
                    continue;
                }
                unsure = `${name} imports ${value}`;
                break;
            }
            if (/[*?]/.test(resolved)) {
                unsure = `${name} imports ${value}`;
                break;
            }
            files.add(resolved);
            pending.push(resolved);
        }
        for (const value of facts.projectReferences) {
            const resolved = resolveMsbuildPath(value, projectDir, fileDir, projectDir);
            if (resolved === undefined || /[*?]/.test(resolved)) {
                unsure = unsure ?? `${name} references ${value}`;
                break;
            }
            references.add(resolved);
        }
        for (const value of facts.itemPaths) {
            const resolved = resolveMsbuildPath(value, projectDir, fileDir, projectDir);
            if (resolved === undefined) {
                unsure = unsure ?? `${name} has the item ${value}`;
                break;
            }
            if (resolved === projectDir || resolved.startsWith(projectDir + path.sep)) {
                continue;
            }
            if (/[*?]/.test(resolved)) {
                const more: string[] = [];
                await listFiles(globRoot(resolved), false, new Set(), more);
                more.forEach(item => files.add(item));
            } else {
                files.add(resolved);
            }
        }
    }
    if (unsure) {
        return { ...base, unsure };
    }
    folderFiles.filter(file => !isRuntimeData(path.relative(projectDir, file), texts)).forEach(file => files.add(file));

    const inputs = await Promise.all([...files].sort().map(stampOf));
    const outputs = await Promise.all((await outputFiles(projectDir)).sort().map(stampOf));
    return { projectPath, inputs, outputs, references: [...references].sort() };
}

/** The project and every project it references, directly or not (scanned once each), in a stable order */
export async function scanProjectClosure(projectPaths: readonly string[]): Promise<ScannedProject[]> {
    const scanned = new Map<string, ScannedProject>();
    let next = [...projectPaths];
    while (next.length > 0) {
        const batch = [...new Set(next)].filter(project => !scanned.has(project));
        const results = await Promise.all(batch.map(scanProject));
        results.forEach(result => scanned.set(result.projectPath, result));
        next = results.flatMap(result => result.references);
    }
    return [...scanned.values()].sort((a, b) => a.projectPath.localeCompare(b.projectPath));
}

/** The outputs of a project's `bin` folder now (after a build) */
export async function scanOutputs(projectPath: string): Promise<FileStamp[]> {
    return Promise.all((await outputFiles(path.dirname(projectPath))).sort().map(stampOf));
}
