import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { legacyConfigPath } from './legacyNugetConfig';
import { xmlAttribute } from './configXml';

/** Credentials of a package source as NuGet would use them, and where they are */
export type SourceCredential =
    | {
        readonly kind: 'clearText'; readonly file: string; readonly line: number; readonly username?: string;
        /** With the environment variables expanded, as NuGet sends it */
        readonly password: string;
        /** The `%NAME%` references in the ClearTextPassword: the value lives in these variables, not in the file */
        readonly passwordVariables?: readonly CredentialVariable[];
    }
    /** From the environment variable `NuGetPackageSourceCredentials_<source name>`, which NuGet prefers to any NuGet.Config */
    | { readonly kind: 'environment'; readonly variable: string; readonly username: string; readonly password: string }
    /**
     * A token kept in VS Code's Secret Storage (#160), for the source with this URL: handed to `dotnet` as `NuGetPackageSourceCredentials_<name>`
     * (the same `variable`), so that NuGet uses it before any NuGet.Config, as an environment variable of the user's own
     */
    | { readonly kind: 'secretStorage'; readonly variable: string; readonly url: string; readonly username: string; readonly password: string }
    /** `Password`: encrypted with Windows DPAPI (base64), readable only on Windows by the user who stored it */
    | { readonly kind: 'encrypted'; readonly file: string; readonly line: number; readonly username?: string; readonly encrypted: string }
    | { readonly kind: 'none' };

/** A `%NAME%` reference in a credential value and whether the variable is set */
export interface CredentialVariable {
    readonly name: string;
    readonly set: boolean;
}

/** The variable's value; names are case-insensitive on Windows, as there */
function readVariable(env: NodeJS.ProcessEnv, name: string, platform: NodeJS.Platform): string | undefined {
    if (!name) {
        return undefined;
    }
    if (platform !== 'win32') {
        return env[name];
    }
    const key = Object.keys(env).find(candidate => candidate.toUpperCase() === name.toUpperCase());
    return key === undefined ? undefined : env[key];
}

/**
 * `%NAME%` expanded as NuGet does it (`Environment.ExpandEnvironmentVariables`, on every system): a variable that is
 * not set stays as written, `$NAME` is not expanded
 */
export function expandEnvironmentVariables(value: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
    // The algorithm of .NET's Environment.ExpandEnvironmentVariablesCore (Unix), which Windows' ExpandEnvironmentStrings matches
    let result = '';
    let last = 0;
    let pos: number;
    while (last < value.length && (pos = value.indexOf('%', last + 1)) >= 0) {
        if (value[last] === '%') {
            const variable = readVariable(env, value.slice(last + 1, pos), platform);
            if (variable !== undefined) {
                result += variable;
                last = pos + 1;
                continue;
            }
        }
        result += value.slice(last, pos);
        last = pos;
    }
    return result + value.slice(last);
}

/** The `%NAME%` references in a value: those set, and those that look like a variable name but are not set */
export function credentialVariables(value: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): CredentialVariable[] {
    const found: CredentialVariable[] = [];
    let last = 0;
    let pos: number;
    while (last < value.length && (pos = value.indexOf('%', last + 1)) >= 0) {
        if (value[last] === '%') {
            const name = value.slice(last + 1, pos);
            const set = readVariable(env, name, platform) !== undefined;
            if (set || /^[A-Za-z_][A-Za-z0-9_.()-]*$/.test(name)) {
                found.push({ name, set });
            }
            if (set) {
                last = pos + 1;
                continue;
            }
        }
        last = pos;
    }
    return found;
}

/** The environment variable NuGet reads credentials for the source from: the plain source name, not encoded */
export const credentialVariableName = (sourceName: string) => `NuGetPackageSourceCredentials_${sourceName}`;

/** The value of `NuGetPackageSourceCredentials_<name>` for these credentials, as NuGet reads it */
export const credentialVariableValue = (username: string, password: string) => `Username=${username};Password=${password}`;

/** The variables the stored tokens are handed to `dotnet` under (feedSecrets.ts): name → the value set and the feed's URL */
let secretStorageVariables: ReadonlyMap<string, { readonly value: string; readonly url: string }> = new Map();

/** feedSecrets.ts: the `NuGetPackageSourceCredentials_<name>` it set from Secret Storage, so that they are told apart from the user's own */
export function setSecretStorageVariables(variables: ReadonlyMap<string, { readonly value: string; readonly url: string }>): void {
    secretStorageVariables = variables;
}

/** `Username=...;Password=...[;ValidAuthenticationTypes=...]` from `NuGetPackageSourceCredentials_<name>`, as NuGet parses it */
export function environmentCredential(sourceName: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): SourceCredential | undefined {
    const variable = credentialVariableName(sourceName);
    const raw = readVariable(env, variable, platform);
    if (!raw) {
        return undefined;
    }
    // NuGet.Client PackageSourceProvider.ReadCredentialFromEnvironment; a value that does not match is ignored there too
    const match = /^Username=(.*?);\s*Password=(.*?)(?:;ValidAuthenticationTypes=(.*?))?$/i.exec(raw.trim());
    if (!match) {
        return undefined;
    }
    const stored = secretStorageVariables.get(variable);
    return stored && stored.value === raw
        ? { kind: 'secretStorage', variable, url: stored.url, username: match[1], password: match[2] }
        : { kind: 'environment', variable, username: match[1], password: match[2] };
}

/** The NuGet.Config of a folder, in any spelling, or undefined */
export const findConfig = (dir: string) => {
    try {
        const name = fs.readdirSync(dir).find(entry => entry.toLowerCase() === 'nuget.config');
        return name ? path.join(dir, name) : undefined;
    } catch {
        return undefined;
    }
};

/** Where NuGet keeps the user config: %AppData%\NuGet on Windows, ~/.nuget/NuGet elsewhere */
export function userConfigDir(home = os.homedir(), env: NodeJS.ProcessEnv = process.env): string {
    return process.platform === 'win32'
        ? path.join(env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'NuGet')
        : path.join(home, '.nuget', 'NuGet');
}

/**
 * The folder of the machine-wide NuGet configs, as NuGet finds it (NuGet.Client `NuGetEnvironment`, `CommonApplicationData`):
 * `%ProgramFiles(x86)%\NuGet\Config` on Windows, `/Library/Application Support/NuGet/Config` on macOS (fixed: NuGet does not
 * read `NUGET_COMMON_APPLICATION_DATA` there), elsewhere `NuGet/Config` below `NUGET_COMMON_APPLICATION_DATA` or `/etc/opt`
 */
export function machineWideConfigDir(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
    const root = platform === 'win32'
        ? env['ProgramFiles(x86)'] ?? env.ProgramFiles ?? 'C:\\Program Files (x86)'
        : platform === 'darwin'
            ? '/Library/Application Support'
            : env.NUGET_COMMON_APPLICATION_DATA || '/etc/opt';
    return path.join(root, 'NuGet', 'Config');
}

/** The machine-wide NuGet configs (the `*.config` files of that folder), sorted by name */
export function machineWideConfigFiles(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string[] {
    const dir = machineWideConfigDir(env, platform);
    try {
        return fs.readdirSync(dir).filter(name => /\.config$/i.test(name)).sort((a, b) => a.localeCompare(b, 'en')).map(name => path.join(dir, name));
    } catch {
        return [];
    }
}

/** The NuGet.Config files NuGet reads for `startDir`, closest first: every folder up to the root, then the user config */
export function nugetConfigFiles(startDir: string, home = os.homedir(), env: NodeJS.ProcessEnv = process.env): string[] {
    const files: string[] = [];
    for (let dir = path.resolve(startDir); ; dir = path.dirname(dir)) {
        const file = findConfig(dir);
        if (file) {
            files.push(file);
        }
        // Visual Studio's solution-level .nuget/NuGet.Config, read next to the solution (dotnet restore does not read it)
        if (dir === path.resolve(startDir)) {
            const legacy = legacyConfigPath(dir);
            if (legacy) {
                files.push(legacy);
            }
        }
        if (path.dirname(dir) === dir) {
            break;
        }
    }
    const user = findConfig(userConfigDir(home, env));
    if (user && !files.includes(user)) {
        files.push(user);
    }
    return files;
}

/** A source name as an XML element name, like .NET's XmlConvert.EncodeLocalName (`My Feed` → `My_x0020_Feed`) */
export function encodeSourceName(name: string): string {
    return [...name].map((char, index) => {
        const valid = index === 0 ? /[A-Za-z_]/.test(char) : /[A-Za-z0-9._-]/.test(char);
        return valid ? char : `_x${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}_`;
    }).join('');
}

/** The text with every comment replaced by spaces (line breaks stay), so offsets and line numbers still fit the file */
const withoutComments = (content: string) => content.replace(/<!--[\s\S]*?-->/g, comment => comment.replace(/[^\n]/g, ' '));

/**
 * The credentials NuGet uses for `sourceName`: those of `NuGetPackageSourceCredentials_<name>`, else those in the first
 * file that has any, with `%NAME%` in Username and ClearTextPassword expanded
 */
export function findCredential(
    files: { path: string; content: string }[], sourceName: string,
    env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform,
): SourceCredential {
    const fromEnvironment = environmentCredential(sourceName, env, platform);
    if (fromEnvironment) {
        return fromEnvironment;
    }
    const element = encodeSourceName(sourceName).replace(/[.]/g, '\\.');
    for (const file of files) {
        const content = withoutComments(file.content);
        const section = /<packageSourceCredentials\b[^>]*>([\s\S]*?)<\/packageSourceCredentials>/i.exec(content);
        if (!section) {
            continue;
        }
        const sectionStart = section.index + section[0].indexOf(section[1]);
        const block = new RegExp(`<${element}(?=[\\s/>])[^>]*>([\\s\\S]*?)</${element}\\s*>`, 'i').exec(section[1]);
        if (!block) {
            continue;
        }
        const blockStart = sectionStart + block.index + block[0].indexOf(block[1]);
        let username: string | undefined;
        let password: { kind: 'clearText' | 'encrypted'; value: string; offset: number } | undefined;
        for (const add of block[1].matchAll(/<add\b[^>]*>/gi)) {
            const key = xmlAttribute(add[0], 'key')?.toLowerCase();
            const value = xmlAttribute(add[0], 'value') ?? '';
            if (key === 'username') {
                username = value;
            } else if (key === 'cleartextpassword') {
                password = { kind: 'clearText', value, offset: blockStart + add.index! };
            } else if (key === 'password' && password?.kind !== 'clearText') {
                password = { kind: 'encrypted', value, offset: blockStart + add.index! };
            }
        }
        if (!password) {
            continue;
        }
        const line = content.slice(0, password.offset).split('\n').length;
        // NuGet expands the variables of every value it reads (AddItem.Value)
        const user = username !== undefined ? { username: expandEnvironmentVariables(username, env, platform) } : {};
        if (password.kind === 'encrypted') {
            return { kind: 'encrypted', file: file.path, line, ...user, encrypted: password.value };
        }
        const variables = credentialVariables(password.value, env, platform);
        return {
            kind: 'clearText', file: file.path, line, ...user, password: expandEnvironmentVariables(password.value, env, platform),
            ...(variables.length > 0 ? { passwordVariables: variables } : {}),
        };
    }
    return { kind: 'none' };
}

/** The credentials NuGet would use for the source, reading the configs fresh (a renewed token counts right away) */
export function readSourceCredential(
    sourceName: string, startDir: string,
    env: NodeJS.ProcessEnv = process.env, home = os.homedir(), platform: NodeJS.Platform = process.platform,
): SourceCredential {
    const files = nugetConfigFiles(startDir, home, env).flatMap(file => {
        try {
            return [{ path: file, content: fs.readFileSync(file, 'utf8') }];
        } catch {
            return [];
        }
    });
    return findCredential(files, sourceName, env, platform);
}

const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Stores `token` as the ClearTextPassword of the source: replaces existing credentials in place (an encrypted
 * Password becomes a ClearTextPassword) or adds them, with the packageSourceCredentials section if needed
 */
export function setClearTextPassword(content: string, sourceName: string, username: string, token: string): string {
    const element = encodeSourceName(sourceName);
    const nl = content.includes('\r\n') ? '\r\n' : '\n';
    const add = (key: string, value: string) => `<add key="${key}" value="${escapeXml(value)}" />`;

    // Match on a copy without comments (same offsets), edit the original
    const masked = withoutComments(content);
    const escaped = element.replace(/[.]/g, '\\.');
    const found = new RegExp(`(<${escaped}(?=[\\s/>])[^>]*>)([\\s\\S]*?)(</${escaped}\\s*>)`, 'i').exec(masked);
    const block = found && {
        index: found.index,
        length: found[0].length,
        open: content.slice(found.index, found.index + found[1].length),
        inner: content.slice(found.index + found[1].length, found.index + found[1].length + found[2].length),
        close: content.slice(found.index + found[0].length - found[3].length, found.index + found[0].length),
    };
    const inSection = block && /<packageSourceCredentials\b/i.test(masked.slice(0, block.index))
        && /<\/packageSourceCredentials>/i.test(masked.slice(block.index));
    if (block && inSection) {
        // Matched on the inner text without comments (same offsets): a password or user name in a comment is neither replaced nor counted (#44)
        let inner = block.inner;
        const maskedInner = masked.slice(block.index + block.open.length, block.index + block.open.length + block.inner.length);
        const passwords = [...maskedInner.matchAll(/[ \t]*<add\b[^>]*\bkey\s*=\s*"(?:ClearTextPassword|Password)"[^>]*>(\r?\n)?/gi)];
        if (passwords.length > 0) {
            // The first one becomes the new ClearTextPassword in its place; a single password entry is kept
            let edited = '';
            let last = 0;
            passwords.forEach((match, index) => {
                edited += inner.slice(last, match.index);
                if (index === 0) {
                    edited += `${/^[ \t]*/.exec(match[0])![0]}${add('ClearTextPassword', token)}${match[1] ?? ''}`;
                }
                last = match.index + match[0].length;
            });
            inner = edited + inner.slice(last);
        } else {
            const indent = /\n([ \t]*)<add\b/.exec(maskedInner)?.[1] ?? '      ';
            inner = `${inner.replace(/\s*$/, '')}${nl}${indent}${add('ClearTextPassword', token)}${nl}${/\n([ \t]*)$/.exec(block.inner)?.[1] ?? '    '}`;
        }
        if (!/\bkey\s*=\s*"Username"/i.test(maskedInner)) {
            const indent = /\n([ \t]*)<add\b/.exec(withoutComments(inner))?.[1] ?? '      ';
            const at = withoutComments(inner).search(/<add\b/i);
            inner = `${inner.slice(0, at)}${add('Username', username)}${nl}${indent}${inner.slice(at)}`;
        }
        return content.slice(0, block.index) + block.open + inner + block.close + content.slice(block.index + block.length);
    }

    const credentials = [
        `    <${element}>`,
        `      ${add('Username', username)}`,
        `      ${add('ClearTextPassword', token)}`,
        `    </${element}>`,
    ].join(nl);
    const sectionEnd = /([ \t]*)<\/packageSourceCredentials>/i.exec(masked);
    if (sectionEnd) {
        return content.slice(0, sectionEnd.index) + credentials + nl + content.slice(sectionEnd.index);
    }
    const configurationEnd = masked.lastIndexOf('</configuration>');
    const section = `  <packageSourceCredentials>${nl}${credentials}${nl}  </packageSourceCredentials>${nl}`;
    return configurationEnd >= 0
        ? content.slice(0, configurationEnd) + section + content.slice(configurationEnd)
        : `<?xml version="1.0" encoding="utf-8"?>${nl}<configuration>${nl}${section}</configuration>${nl}`;
}

/** A ClearTextPassword in a NuGet.Config that holds the token itself (no `%NAME%` reference): what Move to Secret Storage moves */
export interface ClearTextPassword {
    readonly sourceName: string;
    readonly file: string;
    readonly line: number;
    readonly username: string;
    readonly password: string;
}

/** The source name of an XML element name, like .NET's XmlConvert.DecodeName (`My_x0020_Feed` → `My Feed`) */
export const decodeSourceName = (element: string) => element.replace(/_x([0-9A-Fa-f]{4,6})_/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)));

/** The ClearTextPasswords of one NuGet.Config (comments left out) that are tokens, not `%NAME%` references */
export function clearTextPasswords(file: string, content: string): ClearTextPassword[] {
    const masked = withoutComments(content);
    const section = /<packageSourceCredentials\b[^>]*>([\s\S]*?)<\/packageSourceCredentials>/i.exec(masked);
    if (!section) {
        return [];
    }
    const sectionStart = section.index + section[0].indexOf(section[1]);
    const found: ClearTextPassword[] = [];
    for (const block of section[1].matchAll(/<([A-Za-z_][\w.-]*)(?=[\s/>])[^>]*>([\s\S]*?)<\/\1\s*>/g)) {
        const innerStart = sectionStart + block.index! + block[0].indexOf(block[2], block[1].length + 1);
        let username = '';
        let password: { value: string; offset: number } | undefined;
        for (const add of block[2].matchAll(/<add\b[^>]*>/gi)) {
            const key = xmlAttribute(add[0], 'key')?.toLowerCase();
            if (key === 'username') {
                username = xmlAttribute(add[0], 'value') ?? '';
            } else if (key === 'cleartextpassword') {
                password = { value: xmlAttribute(add[0], 'value') ?? '', offset: innerStart + add.index! };
            }
        }
        if (password && password.value && credentialVariables(password.value, {}).length === 0) {
            found.push({ sourceName: decodeSourceName(block[1]), file, line: masked.slice(0, password.offset).split('\n').length, username, password: password.value });
        }
    }
    return found;
}

/**
 * The source's credentials taken out of a NuGet.Config (after they moved to Secret Storage): its element in `<packageSourceCredentials>`
 * goes, and the section too when nothing else is left in it. Comments and everything else stay as they were.
 */
export function removeSourceCredentials(content: string, sourceName: string): string {
    const masked = withoutComments(content);
    const section = /<packageSourceCredentials\b[^>]*>([\s\S]*?)<\/packageSourceCredentials>/i.exec(masked);
    if (!section) {
        return content;
    }
    const sectionStart = section.index + section[0].indexOf(section[1]);
    const element = encodeSourceName(sourceName).replace(/[.]/g, '\\.');
    const block = new RegExp(`[ \\t]*<${element}(?=[\\s/>])[^>]*>[\\s\\S]*?</${element}\\s*>[ \\t]*(\\r?\\n)?`, 'i').exec(section[1]);
    if (!block) {
        return content;
    }
    const start = sectionStart + block.index;
    const edited = content.slice(0, start) + content.slice(start + block[0].length);
    // The section without any element left (only white space): it goes with its line
    const left = withoutComments(edited);
    const emptySection = /[ \t]*<packageSourceCredentials\b[^>]*>\s*<\/packageSourceCredentials>[ \t]*(\r?\n)?/i.exec(left);
    return emptySection ? edited.slice(0, emptySection.index) + edited.slice(emptySection.index + emptySection[0].length) : edited;
}

/** The configured source a request URL belongs to: same origin, longest common path */
export function matchSource<T extends { url: string }>(requestUrl: string, sources: T[]): T | undefined {
    let request: URL;
    try {
        request = new URL(requestUrl);
    } catch {
        return undefined;
    }
    let best: { source: T; score: number } | undefined;
    for (const source of sources) {
        let url: URL;
        try {
            url = new URL(source.url);
        } catch {
            continue;
        }
        if (url.origin !== request.origin) {
            continue;
        }
        const a = url.pathname.split('/');
        const b = request.pathname.split('/');
        let score = 0;
        while (score < a.length && score < b.length && a[score] === b[score]) {
            score++;
        }
        if (!best || score > best.score) {
            best = { source, score };
        }
    }
    return best?.source;
}
