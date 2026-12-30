import * as path from 'path';
import { t } from '../../core/i18n';

/**
 * Projects that target Windows (`net10.0-windows`: WPF, Windows Forms, Windows APIs) on Linux and macOS. The SDK builds them there only
 * with `EnableWindowsTargeting`; without it every restore and build of the project fails with NETSDK1100, which makes a solution of
 * Windows apps and libraries look broken when it is first opened. The pure part: which projects need it, and the edit that adds it.
 */

/** The SDK's error for a Windows project built on another operating system */
export const WINDOWS_TARGETING_ERROR = 'NETSDK1100';

/** A target framework of .NET 5 or later for Windows only (`net10.0-windows`, `net8.0-windows10.0.19041.0`) */
export function isWindowsFramework(framework: string): boolean {
    return /^net\d+\.\d+-windows/i.test(framework.trim());
}

/** The target frameworks of `TargetFramework` and `TargetFrameworks` as MSBuild gives them (`;`-separated, may be empty) */
export function frameworksOf(targetFramework: string | undefined, targetFrameworks: string | undefined): string[] {
    return [...new Set([targetFramework, targetFrameworks].flatMap(value => (value ?? '').split(';')).map(value => value.trim()).filter(Boolean))];
}

/**
 * Whether a project file may target Windows, from its text alone: a `-windows` target framework, UseWPF or UseWindowsForms. Only these
 * are evaluated by MSBuild ({@link needsWindowsTargeting}), so opening a solution starts no process for the other projects.
 */
export function mayTargetWindows(projectXml: string): boolean {
    return /<TargetFrameworks?\b[^>]*>[^<]*-windows/i.test(projectXml)
        || /<(UseWPF|UseWindowsForms)\b[^>]*>\s*true\s*</i.test(projectXml);
}

/** The properties of an evaluation that tell whether the project needs EnableWindowsTargeting */
export interface WindowsTargetingProperties {
    readonly TargetFramework?: string;
    readonly TargetFrameworks?: string;
    readonly EnableWindowsTargeting?: string;
}

/** Whether a project, as MSBuild evaluated it, targets Windows without EnableWindowsTargeting (set in the project or a props file) */
export function needsWindowsTargeting(properties: WindowsTargetingProperties): boolean {
    return (properties.EnableWindowsTargeting ?? '').trim().toLowerCase() !== 'true'
        && frameworksOf(properties.TargetFramework, properties.TargetFrameworks).some(isWindowsFramework);
}

/**
 * The project MSBuild names at the end of an error (`... [/s/App/App.csproj]`, `[C:\s\App.csproj::TargetFramework=net10.0-windows]`);
 * undefined when there is none
 */
export function projectOfMessage(message: string): string | undefined {
    const match = /\[([^\]]+?\.\w*proj)(?:::[^\]]*)?\]\s*$/i.exec(message);
    return match?.[1];
}

/** A diagnostic as far as finding NETSDK1100 needs it (vscode.Diagnostic fits) */
export interface DiagnosticLike {
    readonly code?: string | number | { readonly value: string | number };
    readonly message: string;
}

function codeOf(diagnostic: DiagnosticLike): string {
    const code = typeof diagnostic.code === 'object' ? diagnostic.code.value : diagnostic.code;
    return code === undefined ? '' : String(code);
}

/**
 * The projects the Error List's NETSDK1100 errors name (a build's output read by `$msCompile`: the error is on the SDK's targets file
 * and names the project at the end of its message), each once, in the order found
 */
export function projectsInDiagnostics(entries: ReadonlyArray<readonly [unknown, readonly DiagnosticLike[]]>): string[] {
    const projects: string[] = [];
    for (const [, diagnostics] of entries) {
        for (const diagnostic of diagnostics) {
            const project = codeOf(diagnostic).toUpperCase() === WINDOWS_TARGETING_ERROR ? projectOfMessage(diagnostic.message) : undefined;
            if (project && !projects.includes(project)) {
                projects.push(project);
            }
        }
    }
    return projects;
}

/** Whether a project's app runs only on Windows: the framework F5 runs (the chosen one, when the project has it, else all of them) is a Windows one */
export function runsOnlyOnWindows(frameworks: readonly string[], chosen?: string | null): boolean {
    if (chosen && frameworks.includes(chosen)) {
        return isWindowsFramework(chosen);
    }
    return frameworks.length > 0 && frameworks.every(isWindowsFramework);
}

/**
 * The project file with `<EnableWindowsTargeting>true</EnableWindowsTargeting>`: in its first PropertyGroup without a Condition, after
 * the target framework when that is there (else at the group's end), indented and with the line ends of the file. A property already
 * there (`false`) gets `true`. Without such a PropertyGroup a new one goes first in the project. The rest of the file stays as it was.
 */
export function addEnableWindowsTargeting(projectXml: string): string {
    const eol = projectXml.includes('\r\n') ? '\r\n' : '\n';
    const existing = /(<EnableWindowsTargeting\b[^>]*>)[^<]*(<\/EnableWindowsTargeting>)/i;
    if (existing.test(projectXml)) {
        return projectXml.replace(existing, '$1true$2');
    }
    const group = /([ \t]*)<PropertyGroup(\s*)>([\s\S]*?)([ \t]*)<\/PropertyGroup>/i.exec(projectXml);
    if (group) {
        const [whole, groupIndent, , body] = group;
        const lines = body.split(/\r?\n/);
        const childIndent = lines.map(line => /^([ \t]+)</.exec(line)?.[1]).find(Boolean) ?? `${groupIndent}  `;
        const property = `${childIndent}<EnableWindowsTargeting>true</EnableWindowsTargeting>`;
        const framework = /^[ \t]*<TargetFrameworks?\b[^>]*>[^<]*<\/TargetFrameworks?>[^\r\n]*\r?\n/im.exec(body);
        const newBody = framework
            ? body.slice(0, framework.index + framework[0].length) + property + eol + body.slice(framework.index + framework[0].length)
            : (/\r?\n$/.test(body) || body === '' ? body : body + eol) + property + eol;
        const start = group.index;
        return projectXml.slice(0, start) + whole.replace(body, () => newBody) + projectXml.slice(start + whole.length);
    }
    const project = /<Project\b[^>]*>[^\r\n]*\r?\n?/i.exec(projectXml);
    if (!project) {
        throw new Error(t('The project file has no <Project> element.'));
    }
    const at = project.index + project[0].length;
    const lineEnd = /\r?\n$/.test(project[0]) ? '' : eol;
    const added = `${lineEnd}${eol}  <PropertyGroup>${eol}    <EnableWindowsTargeting>true</EnableWindowsTargeting>${eol}  </PropertyGroup>${eol}`;
    return projectXml.slice(0, at) + added + projectXml.slice(at);
}

/** The project's name as the message shows it (`Shop.Wpf`) */
export function projectName(projectPath: string): string {
    return path.basename(projectPath, path.extname(projectPath));
}
