/**
 * The text of a bug report (Report Issue...): the versions and the log in the layout of the bug template
 * (.github/ISSUE_TEMPLATE/bug.md), and the link that opens a new GitHub issue with it. No VS Code here: the command
 * (reportIssueCommand.ts) collects, these turn it into text. The issue's text stays English, like the log.
 */

export interface ReportInfo {
    /** A description given by the caller (a message's Report Issue button); empty for the user to fill in */
    description?: string;
    editor: { name: string; version: string; host: string; remote?: string; language: string };
    extension: { id: string; version: string };
    /** The C# extensions installed and turned on (one normally) */
    csharp: Array<{ id: string; version: string; active: boolean }>;
    /** The C# Dev Kit's version, undefined when it is not installed */
    devKit: string | undefined;
    /** `dotnet --list-sdks` (or why it did not run) */
    sdks: string;
    /** `dotnet --version` in the workspace folder: the SDK global.json picks */
    workspaceSdk: string;
    os: string;
    solution: { format: string; projects: number } | undefined;
    log: string[];
}

const fence = (text: string) => `\`\`\`\n${text}\n\`\`\``;

export function buildReport(info: ReportInfo): string {
    const { editor } = info;
    const csharp = info.csharp.length
        ? info.csharp.map(c => `${c.id} ${c.version} (${c.active ? 'active' : 'not active'})`).join(', ')
        : 'none installed or turned on';
    const solution = info.solution
        ? `${info.solution.format}, ${info.solution.projects} ${info.solution.projects === 1 ? 'project' : 'projects'}`
        : 'none open';
    return [
        '**What happened, and what you expected**',
        '',
        info.description ?? '',
        '',
        '**Steps**',
        '1. ',
        '',
        '**Setup**',
        `- Editor: ${editor.name} ${editor.version} (${editor.host}${editor.remote ? `, remote ${editor.remote}` : ''}, language ${editor.language})`,
        `- Shinobi .NET Studio: ${info.extension.version}`,
        `- C# extension: ${csharp}`,
        `- C# Dev Kit: ${info.devKit ?? 'not installed'}`,
        '- .NET SDKs (`dotnet --list-sdks`):',
        fence(info.sdks.trim()),
        `- .NET SDK this workspace uses (\`dotnet --version\`): ${info.workspaceSdk.trim()}`,
        `- OS: ${info.os}`,
        `- Solution: ${solution}`,
        '',
        `**Log** (the last ${info.log.length} lines of Output > Shinobi .NET Studio)`,
        '',
        fence(info.log.length ? info.log.join('\n') : '(no log lines yet)'),
        '',
    ].join('\n');
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The ways the home folder shows up in the report, as patterns that end where the folder's name ends (`/home/alicex` is not
 * `/home/alice`). On Windows also with forward slashes and in a file URI (`c%3A/Users/...`), in any case.
 */
export function homeFolderVariants(home: string, platform: NodeJS.Platform): RegExp[] {
    const trimmed = home.replace(/[\\/]+$/, '');
    if (!trimmed) {
        return [];
    }
    const forms = new Set([trimmed]);
    if (platform === 'win32') {
        const forward = trimmed.replace(/\\/g, '/');
        forms.add(forward);
        forms.add(forward.replace(/^([a-zA-Z]):/, '$1%3A'));
    }
    const flags = platform === 'win32' ? 'gi' : 'g';
    return [...forms].map(form => new RegExp(`${escapeRegExp(form)}(?![\\w.-])`, flags));
}

/** The text with the home folder replaced by `~`, and in how many places */
export function replaceHomeFolder(text: string, variants: RegExp[]): { text: string; count: number } {
    let count = 0;
    const replaced = variants.reduce((current, pattern) => current.replace(pattern, () => {
        count++;
        return '~';
    }), text);
    return { text: replaced, count };
}

/**
 * Passwords, tokens, keys and the user:password of URLs in log lines, replaced by ***: also NuGet.Config's
 * `key="ClearTextPassword" value="..."`, connection strings' Password/Pwd (up to the `;`), Azure storage and Service Bus keys,
 * SAS signatures, bearer tokens, JWTs and Azure DevOps personal access tokens (after a key, or as a NuGet.Config value)
 */
export function redactSecrets(text: string): string {
    return text
        .replace(/(\bAuthorization["']?\s*[:=]\s*)[^\r\n]*/gi, '$1***')
        .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1***@')
        // NuGet.Config: <add key="ClearTextPassword" value="..." /> (and Password, any case); the value may have spaces
        .replace(/(\bkey\s*=\s*(["'])(?:cleartext)?password\2\s+value\s*=\s*)(["'])[^"']*\3/gi, '$1$3***$3')
        // An Azure DevOps personal access token (52 characters of base32, no prefix) as a NuGet.Config value
        .replace(/(\bvalue\s*=\s*["'])[a-z2-7]{52}(["'])/gi, '$1***$2')
        // A connection string's password: everything up to the `;` (it may have spaces)
        .replace(/(?<![A-Za-z0-9])((?:cleartext)?password|passwd|pwd)(\s*=\s*)(?!["'])[^;\r\n&"'<>]*/gi, '$1$2***')
        // Azure storage and Service Bus keys and shared access signatures; `sig=` of a SAS URL
        .replace(/\b(AccountKey|SharedAccessKey|SharedAccessSignature)(\s*=\s*)[^;\s"'<>]+/gi, '$1$2***')
        .replace(/([?&;]sig=)[^&;\s"'<>]+/gi, '$1***')
        .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1***')
        // A JWT: three base64url parts, the first `{"` encoded
        .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '***')
        // `_` before the key counts as a boundary (VSS_NUGET_ACCESSTOKEN), a letter not (PublicKeyToken)
        .replace(/(?<![A-Za-z0-9])((?:cleartext)?password|passwd|pwd|(?:access[_-]?)?token|personal[_-]?access[_-]?token|pat|api[_-]?key|(?:client[_-]?)?secret)(["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&"']+)/gi, '$1$2***')
        .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}/g, '***');
}

/** A longer link than this is cut off by browsers or GitHub (VS Code's own issue reporter uses about the same) */
export const MAX_ISSUE_URL = 7500;

/** What the new issue says when its text did not fit into the link */
export const CLIPBOARD_BODY = 'The report was too long for the link: it is in the clipboard, paste it here.';

/**
 * The link to a new issue of `issues` (package.json's bugs.url) with the title, the text and the label bug. A text too long for a link
 * stays out of it (`inClipboard`: the caller puts it into the clipboard; the issue says to paste it).
 */
export function issueUrl(issues: string, title: string, body: string): { url: string; inClipboard: boolean } {
    const make = (text: string) => `${issues.replace(/\/+$/, '')}/new?${title ? `title=${encodeURIComponent(title)}&` : ''}labels=bug&body=${encodeURIComponent(text)}`;
    const url = make(body);
    return url.length <= MAX_ISSUE_URL ? { url, inClipboard: false } : { url: make(CLIPBOARD_BODY), inClipboard: true };
}
