// Environments of .http files as Visual Studio reads them: the nearest http-client.env.json from the .http file's folder up, its sibling
// http-client.env.json.user overriding it, `$shared` as the default of every environment, values with a `provider` read as secrets.
import * as fs from 'fs';
import * as path from 'path';
import { parseJsonc } from '../../core/jsonc';
import type { EnvValue } from './resolve';

export const ENVIRONMENT_FILE = 'http-client.env.json';
const SHARED = '$shared';

/** The texts of an environment file and its .user file */
export interface EnvironmentTexts {
    file: string;
    user?: string;
    /** Where the environment file is (its folder holds the project whose user secrets it reads) */
    path?: string;
}

/** A value with a provider: AspnetUserSecrets, AzureKeyVault, Encrypted */
export interface SecretReference {
    provider: string;
    secretName?: string;
    [key: string]: unknown;
}

type Environments = Record<string, Record<string, unknown>>;

function read(text: string | undefined): Environments {
    if (!text) {
        return {};
    }
    const { value, errors } = parseJsonc(text);
    return !errors.length && value && typeof value === 'object' && !Array.isArray(value) ? value as Environments : {};
}

/** The nearest http-client.env.json from `folder` up, undefined without one */
export function findEnvironmentFile(folder: string): string | undefined {
    for (let current = folder; ; current = path.dirname(current)) {
        const candidate = path.join(current, ENVIRONMENT_FILE);
        if (fs.existsSync(candidate)) {
            return candidate;
        }
        if (path.dirname(current) === current) {
            return undefined;
        }
    }
}

/** The environment files for a .http file in `folder`, undefined without any */
export function loadEnvironments(folder: string): EnvironmentTexts | undefined {
    const file = findEnvironmentFile(folder);
    if (!file) {
        return undefined;
    }
    const readText = (name: string) => { try { return fs.readFileSync(name, 'utf8'); } catch { return undefined; } };
    return { file: readText(file) ?? '', user: readText(`${file}.user`), path: file };
}

export function environmentNames(texts: EnvironmentTexts): string[] {
    const names = [...Object.keys(read(texts.file)), ...Object.keys(read(texts.user))].filter(name => name !== SHARED);
    return [...new Set(names)];
}

/** Every variable name of every environment (for the warning about undefined variables) */
export function allVariableNames(texts: EnvironmentTexts | undefined): Set<string> {
    if (!texts) {
        return new Set();
    }
    return new Set([read(texts.file), read(texts.user)].flatMap(environments => Object.values(environments).flatMap(values =>
        values && typeof values === 'object' ? Object.keys(values) : [])));
}

/** The variables of environment `name` (undefined: $shared only); precedence .user's environment, the file's, .user's $shared, the file's */
export function environmentValues(texts: EnvironmentTexts, name: string | undefined, secret: (reference: SecretReference) => EnvValue): Record<string, EnvValue> {
    const file = read(texts.file);
    const user = read(texts.user);
    const merged: Record<string, unknown> = {
        ...file[SHARED], ...user[SHARED],
        ...(name ? file[name] : {}), ...(name ? user[name] : {}),
    };
    const values: Record<string, EnvValue> = {};
    for (const [key, value] of Object.entries(merged)) {
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
            values[key] = String(value);
        } else if (value && typeof value === 'object' && typeof (value as SecretReference).provider === 'string') {
            values[key] = secret(value as SecretReference);
        }
    }
    return values;
}

/** The UserSecretsId of the project in the folder; undefined without one, or when the folder or project can't be read */
export function userSecretsIdOf(folder: string): string | undefined {
    try {
        const project = fs.readdirSync(folder).find(entry => /\.(cs|vb|fs)proj$/i.test(entry));
        return project ? /<UserSecretsId>\s*([^<\s]+)\s*<\/UserSecretsId>/i.exec(fs.readFileSync(path.join(folder, project), 'utf8'))?.[1] : undefined;
    } catch {
        return undefined;
    }
}

/** Where `dotnet user-secrets` keeps the secrets of a UserSecretsId */
export function userSecretsFile(id: string, platform: NodeJS.Platform, env: Record<string, string | undefined>): string {
    return platform === 'win32'
        ? path.join(env.APPDATA ?? '', 'Microsoft', 'UserSecrets', id, 'secrets.json')
        : path.join(env.HOME ?? '', '.microsoft', 'usersecrets', id, 'secrets.json');
}

/** secrets.json's values by their configuration names (nested objects joined with `:`) */
export function flattenSecrets(value: unknown, prefix = ''): Record<string, string> {
    const result: Record<string, string> = {};
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
            const name = prefix ? `${prefix}:${key}` : key;
            if (inner && typeof inner === 'object') {
                Object.assign(result, flattenSecrets(inner, name));
            } else if (inner !== null && inner !== undefined) {
                result[name] = String(inner);
            }
        }
    }
    return result;
}

/** NAME=value lines of a .env file (dotenv's format: # comments, optional `export`, quotes around the value) */
export function parseDotenv(text: string): Record<string, string> {
    const values: Record<string, string> = {};
    for (const line of text.split(/\r?\n/)) {
        const match = /^\s*(?:export\s+)?([\w.-]+)\s*=\s*(.*?)\s*$/.exec(line);
        if (match) {
            const quoted = /^(["'])(.*)\1$/.exec(match[2]);
            values[match[1]] = quoted ? quoted[2] : match[2];
        }
    }
    return values;
}

/** The project's folder of a .http file in `folder`: the nearest folder up with a project file; `folder` itself without one */
export function findProjectFolder(folder: string): string {
    for (let current = folder; ; current = path.dirname(current)) {
        let entries: string[] = [];
        try {
            entries = fs.readdirSync(current);
        } catch {
            // unreadable: go on up
        }
        if (entries.some(entry => /\.(cs|vb|fs)proj$/i.test(entry))) {
            return current;
        }
        if (path.dirname(current) === current) {
            return folder;
        }
    }
}
