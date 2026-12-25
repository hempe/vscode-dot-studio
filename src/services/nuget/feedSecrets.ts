import type * as vscode from 'vscode';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { configuredSourcesSync } from './configSources';
import { credentialVariableName, credentialVariableValue, findConfig, setSecretStorageVariables } from './nugetCredentials';
import { isUnencrypted } from './httpGet';

const log = logger('FeedSecrets');

/** A feed token kept in VS Code's Secret Storage (#160), by the feed's URL; `name` is the source's name when it was entered */
export interface StoredFeedCredential {
    readonly url: string;
    readonly name: string;
    readonly username: string;
    readonly password: string;
}

/** One secret holds every stored feed token, as JSON by feed key: Secret Storage can't list its keys */
export const SECRET_KEY = 'shinobi.nuget.feedCredentials';

/** A feed's URL as the key of its token: without white space and trailing slashes, in lower case */
export const feedKey = (url: string) => url.trim().replace(/\/+$/, '').toLowerCase();

/** The variable NuGet reads, as a key for comparing (names of variables are case-insensitive on Windows) */
const variableKey = (name: string, platform: NodeJS.Platform) => platform === 'win32' ? name.toLowerCase() : name;

/**
 * The `NuGetPackageSourceCredentials_<name>` variables for the stored tokens: one for each source name the NuGet.Configs give (`definitions`:
 * every source of the solution's configs and of projects with a config of their own) whose every definition has the stored token's URL. A
 * name that points to another URL anywhere gets none (the token would go to that feed), nor does a feed over http:// to another machine
 * (no credentials over unencrypted connections), nor a name whose variable the user set (NuGet uses that one; it stays theirs).
 */
export function secretVariables(
    stored: readonly StoredFeedCredential[], definitions: readonly { readonly name: string; readonly url: string }[],
    userVariables: ReadonlySet<string>, platform: NodeJS.Platform = process.platform,
): Map<string, { value: string; url: string }> {
    const byKey = new Map(stored.map(credential => [feedKey(credential.url), credential]));
    const names = new Map<string, { name: string; urls: Set<string> }>();
    for (const definition of definitions) {
        const key = definition.name.toLowerCase();
        const entry = names.get(key) ?? { name: definition.name, urls: new Set<string>() };
        entry.urls.add(feedKey(definition.url));
        names.set(key, entry);
    }
    const variables = new Map<string, { value: string; url: string }>();
    for (const { name, urls } of names.values()) {
        const credential = urls.size === 1 ? byKey.get([...urls][0]) : undefined;
        const variable = credentialVariableName(name);
        if (!credential || isUnencrypted(credential.url) || userVariables.has(variableKey(variable, platform))) {
            continue;
        }
        variables.set(variable, { value: credentialVariableValue(credential.username, credential.password), url: credential.url });
    }
    return variables;
}

/** The stored tokens of the secret's JSON; anything else (none, damaged) is no token */
export function parseStored(json: string | undefined): StoredFeedCredential[] {
    if (!json) {
        return [];
    }
    try {
        const parsed = JSON.parse(json) as Record<string, Partial<StoredFeedCredential>>;
        return Object.values(parsed).filter((entry): entry is StoredFeedCredential =>
            !!entry && typeof entry.url === 'string' && typeof entry.name === 'string' && typeof entry.username === 'string' && typeof entry.password === 'string');
    } catch {
        return [];
    }
}

/** Where the solution's sources are read from (the solution's folder) and the folders of its projects */
export interface SourceFolders {
    startDir(): string;
    projectDirs(): readonly string[];
}

/** Every source definition `dotnet` meets for the solution: its configs, and those of projects with a NuGet.Config between them and it */
export function sourceDefinitions(folders: SourceFolders): { name: string; url: string }[] {
    const startDir = path.resolve(folders.startDir());
    const definitions = configuredSourcesSync(startDir).filter(source => !source.isLocal);
    const ownConfig = (dir: string) => {
        for (let current = path.resolve(dir); current !== startDir && path.dirname(current) !== current; current = path.dirname(current)) {
            if (findConfig(current)) {
                return true;
            }
        }
        return false;
    };
    for (const dir of new Set(folders.projectDirs())) {
        if (ownConfig(dir)) {
            definitions.push(...configuredSourcesSync(dir).filter(source => !source.isLocal));
        }
    }
    return definitions;
}

/**
 * Feed tokens in VS Code's Secret Storage instead of NuGet.Config (#160). While VS Code runs they are handed to `dotnet` as NuGet's own
 * `NuGetPackageSourceCredentials_<name>` variables: in the environment of this window's extension host (every `dotnet` the extension
 * starts) and, through the extension's environment variable collection (not saved), of the terminals and tasks VS Code opens.
 */
export class FeedSecrets {
    private static secrets: vscode.SecretStorage | undefined;
    private static environment: vscode.EnvironmentVariableCollection | undefined;
    private static folders: SourceFolders | undefined;
    private static stored: StoredFeedCredential[] = [];
    private static applied = new Map<string, { value: string; url: string }>();
    /** The credential variables the user set before VS Code started: those stay theirs */
    private static userVariables = new Set(Object.keys(process.env)
        .filter(name => /^NuGetPackageSourceCredentials_/i.test(name)).map(name => variableKey(name, process.platform)));
    private static readonly listeners = new Set<() => void>();

    /** Loads the stored tokens and hands them out; follows changes of the secret (also from another window) */
    public static async init(secrets: vscode.SecretStorage, environment: vscode.EnvironmentVariableCollection, folders: SourceFolders): Promise<vscode.Disposable> {
        this.secrets = secrets;
        this.environment = environment;
        this.folders = folders;
        environment.persistent = false;
        const subscription = secrets.onDidChange(event => {
            if (event.key === SECRET_KEY) {
                void this.load();
            }
        });
        await this.load();
        return subscription;
    }

    /** Called when something changes: a token stored or forgotten */
    public static onDidChange(listener: () => void): { dispose(): void } {
        this.listeners.add(listener);
        return { dispose: () => { this.listeners.delete(listener); } };
    }

    public static list(): readonly StoredFeedCredential[] {
        return this.stored;
    }

    public static find(url: string): StoredFeedCredential | undefined {
        return this.stored.find(credential => feedKey(credential.url) === feedKey(url));
    }

    /** Whether a stored token is handed to `dotnet` under this source name now */
    public static handsOut(sourceName: string): boolean {
        const variable = credentialVariableName(sourceName);
        return [...this.applied.keys()].some(name => variableKey(name, process.platform) === variableKey(variable, process.platform));
    }

    /** Stores a feed's token (replacing one it had) and hands it out at once */
    public static async store(credential: StoredFeedCredential): Promise<void> {
        log.info(`Storing a feed token for ${credential.url}`);
        await this.write([...this.stored.filter(known => feedKey(known.url) !== feedKey(credential.url)), credential]);
    }

    /** Forgets the tokens of these feeds */
    public static async forget(urls: readonly string[]): Promise<void> {
        log.info(`Forgetting the stored feed tokens of ${urls.join(', ')}`);
        const keys = new Set(urls.map(feedKey));
        await this.write(this.stored.filter(known => !keys.has(feedKey(known.url))));
    }

    /** Hands the tokens out again under the names the NuGet.Configs give now (a solution opened, a config edited, sources changed) */
    public static refresh(): void {
        if (!this.folders) {
            return;
        }
        let definitions: { name: string; url: string }[] = [];
        try {
            definitions = this.stored.length > 0 ? sourceDefinitions(this.folders) : [];
        } catch (error) {
            log.warn('Could not read the package sources for the stored feed tokens:', error);
        }
        this.apply(secretVariables(this.stored, definitions, this.userVariables));
    }

    /** Tests: a fresh start, with the user's own credential variables */
    public static resetForTests(userVariables: readonly string[] = []): void {
        this.apply(new Map());
        this.secrets = this.environment = this.folders = undefined;
        this.stored = [];
        this.applied = new Map();
        this.userVariables = new Set(userVariables.map(name => variableKey(name, process.platform)));
        this.listeners.clear();
        setSecretStorageVariables(new Map());
    }

    private static async load(): Promise<void> {
        try {
            this.stored = parseStored(await this.secrets?.get(SECRET_KEY));
        } catch (error) {
            log.warn('Could not read the stored feed tokens:', error);
            this.stored = [];
        }
        this.refresh();
        this.listeners.forEach(listener => listener());
    }

    private static async write(stored: StoredFeedCredential[]): Promise<void> {
        if (!this.secrets) {
            throw new Error(t('VS Code\'s Secret Storage is not ready yet.'));
        }
        this.stored = stored;
        await this.secrets.store(SECRET_KEY, JSON.stringify(Object.fromEntries(stored.map(credential => [feedKey(credential.url), credential]))));
        this.refresh();
        this.listeners.forEach(listener => listener());
    }

    private static apply(variables: Map<string, { value: string; url: string }>): void {
        for (const name of this.applied.keys()) {
            if (!variables.has(name)) {
                delete process.env[name];
                this.environment?.delete(name);
            }
        }
        for (const [name, { value }] of variables) {
            process.env[name] = value;
            this.environment?.replace(name, value);
        }
        if (variables.size !== this.applied.size || [...variables.keys()].some(name => !this.applied.has(name))) {
            log.info(`Stored feed tokens handed to dotnet for: ${[...variables.keys()].map(name => name.replace(/^NuGetPackageSourceCredentials_/, '')).join(', ') || 'none'}`);
        }
        this.applied = variables;
        setSecretStorageVariables(variables);
    }
}
