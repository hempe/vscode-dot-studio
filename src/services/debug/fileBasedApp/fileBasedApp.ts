import * as path from 'path';

/**
 * File-based apps (.NET 10, `dotnet run app.cs`): a single .cs file with top-level statements and no project, its packages and SDK in
 * `#:` directives (GitHub issue #170). Here what decides that a file is one and how it is built and started, free of VS Code.
 */

/** The SDK that first runs a single .cs file */
export const FILE_BASED_APP_SDK_MAJOR = 10;

/** File names of the project files that own the .cs files of their folder and below (SDK-style globbing) */
const PROJECT_FILE = /\.(csproj|fsproj|vbproj)$/i;

/** A type or namespace at the start of a line: the file declares types, it is not a program of top-level statements */
const DECLARATION = /^((public|internal|private|protected|static|sealed|abstract|partial|file|readonly|unsafe|ref|new)\s+)*(class|struct|record|interface|enum|delegate|namespace)\b/;
/** `using X;`, `using static X;`, `global using X;`, `using A = B;` (not `using var x = ...;` or `using (...)`, which are statements) */
const USING_DIRECTIVE = /^(global\s+)?using\s+(static\s+)?(unsafe\s+)?@?\w[\w.]*(\s*=\s*[^;]+)?\s*;/;

/**
 * Whether a C# file's text is a program of its own: a `#!` line, a `#:` directive (`#:package`, `#:sdk`, `#:property`), or a statement
 * before the first type or namespace (top-level statements; they must come before the types). A file of types only is not.
 */
export function looksLikeFileBasedApp(text: string): boolean {
    const source = text.replace(/^\uFEFF/, '');
    if (source.startsWith('#!')) {
        return true;
    }
    const lines = source.replace(/\/\*[\s\S]*?\*\//g, '').split(/\r?\n/);
    for (const raw of lines) {
        const line = raw.trim();
        if (line.startsWith('#:')) {
            return true;
        }
        if (line === '' || line.startsWith('//') || line.startsWith('#') || line.startsWith('[') || line.startsWith('extern alias ')
            || USING_DIRECTIVE.test(line)) {
            continue;
        }
        return !DECLARATION.test(line);
    }
    return false;
}

/** Whether `child` is `parent` or inside it */
export function isInside(parent: string, child: string): boolean {
    const relative = path.relative(parent, child);
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * The folder of the project that owns `filePath`: the nearest folder from the file's own up to `stopAt` (the workspace folder; without
 * one up to the root) with a project file in it (`hasProjectFile` lists a folder's names). Undefined: no project owns the file.
 */
export async function owningProjectFolder(filePath: string, stopAt: string | undefined, listFolder: (folder: string) => Promise<readonly string[]>): Promise<string | undefined> {
    let folder = path.dirname(filePath);
    for (;;) {
        const names = await listFolder(folder).catch(() => [] as readonly string[]);
        if (names.some(name => PROJECT_FILE.test(name))) {
            return folder;
        }
        const parent = path.dirname(folder);
        if (parent === folder || (stopAt !== undefined && path.relative(stopAt, folder) === '')) {
            return undefined;
        }
        folder = parent;
    }
}

/** The major version in `dotnet --version`'s output (`10.0.116`, `11.0.100-preview.1`); undefined when it is not a version */
export function sdkMajor(versionOutput: string): number | undefined {
    const match = /^(\d+)\.\d+/.exec(versionOutput.trim());
    return match ? Number(match[1]) : undefined;
}

/** The build configuration of a file-based app: Release when the solution's is Release, else Debug (the two a single file knows) */
export function fileConfiguration(activeConfiguration: string | undefined): 'Debug' | 'Release' {
    return /^release$/i.test(activeConfiguration ?? '') ? 'Release' : 'Debug';
}

/**
 * `dotnet` arguments that build the file for F5, with full paths for `$msCompile`. The 10 SDK takes the file for a project file (MSB4025
 * "Data at the root level is invalid") when `-nologo` or `-consoleLoggerParameters` come with it (10.0.116; 11.0.101 takes them), so the
 * console logger's ForceNoAlign is only given from 11 on.
 */
export function fileBuildArgs(filePath: string, configuration: string, major: number): string[] {
    return ['build', filePath, '--configuration', configuration, '-property:GenerateFullPaths=true',
        ...(major > FILE_BASED_APP_SDK_MAJOR ? ['-nologo', '-consoleLoggerParameters:NoSummary;ForceNoAlign'] : [])];
}

/** `dotnet` arguments that print the built program's path (one property: its value alone) */
export function fileTargetPathArgs(filePath: string, configuration: string): string[] {
    return ['build', filePath, '--configuration', configuration, '-getProperty:TargetPath'];
}

/** `dotnet` arguments for Ctrl+F5: `dotnet run <file>` builds and runs it */
export function fileRunArgs(filePath: string, configuration: string): string[] {
    return ['run', filePath, '--configuration', configuration];
}

/** The program's path in the output of `fileTargetPathArgs`: its last line that is a path; undefined when there is none */
export function parseTargetPath(output: string): string | undefined {
    const lines = output.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const last = lines[lines.length - 1];
    return last && /\.(dll|exe)$/i.test(last) && path.isAbsolute(last) ? last : undefined;
}

/** The nearest global.json from `folder` up (it chooses the SDK `dotnet` takes there); undefined when there is none */
export function findGlobalJson(folder: string, exists: (file: string) => boolean): string | undefined {
    for (let current = folder; ; current = path.dirname(current)) {
        const candidate = path.join(current, 'global.json');
        if (exists(candidate)) {
            return candidate;
        }
        if (path.dirname(current) === current) {
            return undefined;
        }
    }
}

/**
 * The `coreclr` launch for the built file: started in the file's folder, as `dotnet run app.cs` there would. `type`: the C# backend's
 * (csharpDebugType: the host's own type when vscode-roslyn-host is the backend)
 */
export function fileLaunchConfiguration(filePath: string, program: string, console: string, type = 'coreclr'): Record<string, unknown> {
    return {
        name: path.basename(filePath),
        type,
        request: 'launch',
        program,
        args: [],
        cwd: path.dirname(filePath),
        console,
        stopAtEntry: false,
    };
}
