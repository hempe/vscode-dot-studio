import { isExecutableProject } from '../../parsers/projectKind';
import { isAspireAppHost } from '../debug/aspire/aspireAppHost';
import type { TreeNodeContributor } from '../solution/treeNodeContributors';

/**
 * Add > .NET Aspire Orchestrator Support (Visual Studio's, on web and worker projects): the pure parts. Which projects get it, the
 * names of the AppHost and ServiceDefaults, the registration in the AppHost's `AppHost.cs` and the ServiceDefaults calls in the
 * project's `Program.cs` (docs/superpowers/plans/2026-12-17-aspire-probe.md, section 3, on branch probe/aspire). The VS Code side
 * is in orchestrationCommand.ts.
 */

const withoutComments = (xml: string) => xml.replace(/<!--[\s\S]*?-->/g, '');

function projectSdks(xml: string): string[] {
    return [
        ...[...xml.matchAll(/<Project\b[^>]*\bSdk\s*=\s*"([^"]+)"/gi)].flatMap(m => m[1].split(';')),
        ...[...xml.matchAll(/<Sdk\b[^>]*\bName\s*=\s*"([^"]+)"/gi)].map(m => m[1]),
    ].map(sdk => sdk.trim().split('/')[0]);
}

/** Whether the project is a ServiceDefaults project (`IsAspireSharedProject`, as the template writes it) */
export function isServiceDefaultsProject(projectXml: string): boolean {
    return /<IsAspireSharedProject>\s*true\s*<\/IsAspireSharedProject>/i.test(withoutComments(projectXml));
}

/** A web project (the web SDK) or a worker (the worker SDK); undefined for anything else */
export function orchestrationServiceKind(projectXml: string): 'web' | 'worker' | undefined {
    const sdks = projectSdks(withoutComments(projectXml));
    if (sdks.some(sdk => /^Microsoft\.NET\.Sdk\.Web$/i.test(sdk))) {
        return 'web';
    }
    return sdks.some(sdk => /^Microsoft\.NET\.Sdk\.Worker$/i.test(sdk)) ? 'worker' : undefined;
}

/** Whether the project gets Add > .NET Aspire Orchestrator Support: a web or worker app that is neither an AppHost nor a ServiceDefaults */
export function isOrchestrationCandidate(projectXml: string): boolean {
    return orchestrationServiceKind(projectXml) !== undefined
        && isExecutableProject(projectXml)
        && !isAspireAppHost(projectXml)
        && !isServiceDefaultsProject(projectXml);
}

/** The class Aspire generates for a project reference of the AppHost (`Projects.Shop_Web`) */
export function projectsClassName(projectName: string): string {
    return projectName.replace(/[^A-Za-z0-9_]/g, '_');
}

/**
 * The resource name of a project in the AppHost: its name in lower case, as Visual Studio writes it, with hyphens where Aspire
 * allows only ASCII letters, digits and single hyphens and wants a letter first; a number when `appHostSource` uses it already
 */
export function aspireResourceName(projectName: string, appHostSource: string): string {
    let base = projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (!/^[a-z]/.test(base)) {
        base = `p${base}`;
    }
    const used = (name: string) => new RegExp(`\\(\\s*"${name}"`).test(appHostSource);
    if (!used(base)) {
        return base;
    }
    for (let n = 2; ; n++) {
        if (!used(`${base}${n}`)) {
            return `${base}${n}`;
        }
    }
}

/** `<prefix>.AppHost` and `<prefix>.ServiceDefaults` (Visual Studio names them after the solution), with a number when `taken` */
export function orchestrationProjectNames(prefix: string, taken: (name: string) => boolean): { appHost: string; serviceDefaults: string } {
    const free = (name: string) => {
        if (!taken(name)) {
            return name;
        }
        for (let n = 1; ; n++) {
            if (!taken(`${name}${n}`)) {
                return `${name}${n}`;
            }
        }
    };
    return { appHost: free(`${prefix}.AppHost`), serviceDefaults: free(`${prefix}.ServiceDefaults`) };
}

/**
 * How the AppHost registers a project: Aspire 17 (`Aspire.Hosting.Dotnet`, no AppHost SDK) by path, `AddDotnetProject("x", "../X/X.csproj")`;
 * Aspire 8 to 13 (the `Aspire.AppHost.Sdk` SDK, or an AppHost package before 17) with a ProjectReference and `AddProject<Projects.X>("x")`.
 * `centralVersion`: the AppHost package's version in Directory.Packages.props, for a reference without a version
 */
export function appHostRegistrationStyle(appHostXml: string, centralVersion?: string): 'path' | 'projectReference' {
    const xml = withoutComments(appHostXml);
    if (/<PackageReference\b[^>]*\b(?:Include|Update)\s*=\s*["']Aspire\.Hosting\.Dotnet["']/i.test(xml)) {
        return 'path';
    }
    if (projectSdks(xml).some(sdk => /^Aspire\.AppHost\.Sdk$/i.test(sdk))) {
        return 'projectReference';
    }
    const element = /<PackageReference\b[^>]*\b(?:Include|Update)\s*=\s*["']Aspire\.Hosting\.AppHost["'][^>]*>/i.exec(xml)?.[0];
    const version = /\bVersion\s*=\s*["']([^"']*)["']/i.exec(element ?? '')?.[1] ?? (element ? centralVersion : undefined);
    const major = Number(/^\[?\s*(\d+)\./.exec(version ?? '')?.[1]);
    return Number.isFinite(major) && major > 0 && major < 17 ? 'projectReference' : 'path';
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isBlank = (line: string | undefined) => line !== undefined && line.trim() === '';
const indentOf = (line: string) => /^\s*/.exec(line)?.[0] ?? '';

/** The index of the line holding the `;` that ends the statement whose call starts at `openParen` (the offset of its `(`) */
function statementEndLine(text: string, openParen: number): number | undefined {
    let depth = 0;
    for (let i = openParen; i < text.length; i++) {
        const c = text[i];
        if (c === '(') {
            depth++;
        } else if (c === ')') {
            depth--;
        } else if (c === ';' && depth === 0) {
            return text.slice(0, i).split('\n').length - 1;
        }
    }
    return undefined;
}

/** Inserts `line` at `index`, with a blank line before and after unless there is one already */
function insertSpaced(lines: string[], index: number, line: string): void {
    const block = [
        ...(index > 0 && !isBlank(lines[index - 1]) ? [''] : []),
        line,
        ...(index < lines.length && !isBlank(lines[index]) ? [''] : []),
    ];
    lines.splice(index, 0, ...block);
}

/** Splits into lines without their `\r`; joins back with the file's line ending */
function splitLines(text: string): { lines: string[]; eol: string } {
    return { lines: text.split(/\r?\n/), eol: text.includes('\r\n') ? '\r\n' : '\n' };
}

export type AppHostRegistration =
    | { text: string; resourceName: string }
    | { alreadyRegistered: true }
    /** The AppHost has no `DistributedApplication.CreateBuilder`: the line to add by hand */
    | { line: string };

/**
 * Registers the project in the AppHost's entry file (`AppHost.cs`, `Program.cs` before Aspire 9.4): the line goes before
 * `builder.Build().Run()`, after the registrations already there; without that call right after `CreateBuilder`.
 * `relativePath`: the project file from the AppHost's folder, with forward slashes.
 */
export function registerInAppHost(source: string, project: { name: string; relativePath: string }, style: 'path' | 'projectReference'): AppHostRegistration {
    const className = projectsClassName(project.name);
    const pathPattern = escapeRegExp(project.relativePath).replace(/\//g, '[\\\\/]');
    if (new RegExp(`"${pathPattern}"`, 'i').test(source) || new RegExp(`\\bProjects\\.${escapeRegExp(className)}\\s*>`).test(source)) {
        return { alreadyRegistered: true };
    }
    const resourceName = aspireResourceName(project.name, source);
    const call = (builder: string) => style === 'path'
        ? `${builder}.AddDotnetProject("${resourceName}", "${project.relativePath}");`
        : `${builder}.AddProject<Projects.${className}>("${resourceName}");`;

    const create = /\bvar\s+(\w+)\s*=\s*DistributedApplication\.CreateBuilder\s*\(/.exec(source);
    if (!create) {
        return { line: call('builder') };
    }
    const builder = create[1];
    const { lines, eol } = splitLines(source);
    const run = new RegExp(`^\\s*(?:await\\s+)?${builder}\\s*\\.\\s*Build\\s*\\(\\s*\\)\\s*\\.\\s*Run(?:Async)?\\s*\\(`);
    const runLine = lines.findIndex(line => run.test(line));
    if (runLine >= 0) {
        lines.splice(runLine, 0, indentOf(lines[runLine]) + call(builder), '');
        return { text: lines.join(eol), resourceName };
    }
    const end = statementEndLine(source, create.index + create[0].length - 1);
    if (end === undefined) {
        return { line: call(builder) };
    }
    lines.splice(end + 1, 0, indentOf(lines[end]) + call(builder));
    return { text: lines.join(eol), resourceName };
}

/**
 * Adds `builder.AddServiceDefaults();` after the `WebApplication.CreateBuilder` (a worker: `Host.CreateApplicationBuilder`) statement
 * and, in a web app, `app.MapDefaultEndpoints();` before `app.Run()` (without one, right after `builder.Build()`): only in a
 * top-level `Program.cs` (or a Main) that creates the builder that way. `missing`: the lines it could not place, to add by hand.
 */
export function addServiceDefaultsCalls(program: string, kind: 'web' | 'worker'): { text: string; missing: string[] } {
    const factories = kind === 'web'
        ? 'WebApplication\\.Create(?:Slim|Empty)?Builder'
        : '(?:WebApplication\\.Create(?:Slim|Empty)?Builder|Host\\.Create(?:Empty)?ApplicationBuilder)';
    const create = new RegExp(`\\b(?:var|WebApplicationBuilder|HostApplicationBuilder)\\s+(\\w+)\\s*=\\s*${factories}\\s*\\(`).exec(program);
    const hasDefaults = /\.\s*AddServiceDefaults\s*\(/.test(program);
    const hasEndpoints = kind === 'worker' || /\.\s*MapDefaultEndpoints\s*\(/.test(program);
    const builder = create?.[1] ?? 'builder';
    const missing: string[] = [];
    const end = create ? statementEndLine(program, create.index + create[0].length - 1) : undefined;
    if (!create || end === undefined) {
        return {
            text: program,
            missing: [...(hasDefaults ? [] : [`${builder}.AddServiceDefaults();`]), ...(hasEndpoints ? [] : ['app.MapDefaultEndpoints();'])],
        };
    }
    const { lines, eol } = splitLines(program);
    const indent = indentOf(lines[end]);
    // From the bottom up, so the line numbers found stay right
    if (!hasEndpoints) {
        const build = new RegExp(`^\\s*(?:var|WebApplication)\\s+(\\w+)\\s*=\\s*${builder}\\s*\\.\\s*Build\\s*\\(\\s*\\)\\s*;`);
        const buildLine = lines.findIndex(line => build.test(line));
        if (buildLine < 0) {
            missing.push('app.MapDefaultEndpoints();');
        } else {
            const app = build.exec(lines[buildLine])![1];
            const run = new RegExp(`^\\s*(?:await\\s+)?${app}\\s*\\.\\s*Run(?:Async)?\\s*\\(`);
            let runLine = -1;
            lines.forEach((line, index) => {
                if (index > buildLine && run.test(line)) {
                    runLine = index;
                }
            });
            insertSpaced(lines, runLine >= 0 ? runLine : buildLine + 1, `${indent}${app}.MapDefaultEndpoints();`);
        }
    }
    if (!hasDefaults) {
        insertSpaced(lines, end + 1, `${indent}${builder}.AddServiceDefaults();`);
    }
    return { text: lines.join(eol), missing };
}

/** `net10.0`, `net8.0-windows` → [10, 0]; undefined for other frameworks (netstandard, netcoreapp, .NET Framework) */
function netVersion(framework: string): [number, number] | undefined {
    const match = /^net(\d+)\.(\d+)/i.exec(framework);
    return match && Number(match[1]) >= 5 ? [Number(match[1]), Number(match[2])] : undefined;
}

const compare = (a: [number, number], b: [number, number]) => a[0] - b[0] || a[1] - b[1];

/**
 * The `--framework` for the AppHost and ServiceDefaults templates: the project's (the lowest, multi-targeted) when the templates
 * offer it, else the newest they offer below it, so the project can reference ServiceDefaults. `tooOld`: the project's framework is
 * older than any the templates make. Empty when the templates have no framework choice or the project's framework is unknown.
 */
export function templateFramework(projectFrameworks: readonly string[], choices: readonly string[]): { framework?: string; tooOld?: string; oldest?: string } {
    const project = projectFrameworks
        .map(framework => ({ framework, version: netVersion(framework) }))
        .filter((entry): entry is { framework: string; version: [number, number] } => entry.version !== undefined)
        .sort((a, b) => compare(a.version, b.version))[0];
    const offered = choices
        .map(framework => ({ framework, version: netVersion(framework) }))
        .filter((entry): entry is { framework: string; version: [number, number] } => entry.version !== undefined)
        .sort((a, b) => compare(a.version, b.version));
    if (!project || offered.length === 0) {
        return {};
    }
    const usable = offered.filter(entry => compare(entry.version, project.version) <= 0);
    return usable.length > 0
        ? { framework: usable[usable.length - 1].framework }
        : { tooOld: project.framework, oldest: offered[0].framework };
}

/** Marks the projects that get Add > .NET Aspire Orchestrator Support in the tree */
export const aspireOrchestrationContributor: TreeNodeContributor = {
    marks: ({ projectXml }) => ({ marks: { canAddAspireOrchestration: isOrchestrationCandidate(projectXml) } }),
};
