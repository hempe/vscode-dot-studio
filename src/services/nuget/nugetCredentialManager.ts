import { logger } from '../../core/logger';
import { PackageSource } from '../../types/nuget';
import { readSourceCredential, SourceCredential } from './nugetCredentials';
import { basicAuth, configStartDir, reportCredentialsNotSent, sourceForUrl } from './feedAuth';
import { askPlugins, AskOptions, CredentialPlugin, findCredentialPlugins } from './credentialPlugins';
import { decryptNuGetPassword } from './dpapi';
import { isUnencrypted } from './httpGet';
import { onNuGetCachesInvalidated } from './nugetCaches';

const log = logger('NuGetCredentialManager');

/** After a credential plugin had nothing for a source, it is not asked again for this long (or until Refresh or Sign In) */
const DECLINED_MS = 5 * 60 * 1000;

const basic = (username: string, password: string) => Buffer.from(`${username}:${password}`).toString('base64');
const sourceKey = (url: string) => url.trim().replace(/\/+$/, '').toLowerCase();

/** Tokens the credential plugins gave, by source: in memory only, until the feed rejects them */
const pluginTokens = new Map<string, string>();
const declined = new Map<string, number>();
const asking = new Map<string, Promise<string | undefined>>();
let pluginFinder: () => CredentialPlugin[] = () => findCredentialPlugins();

onNuGetCachesInvalidated(() => { declined.clear(); });

/**
 * Credentials for NuGet sources, as NuGet finds them: the NuGet.Config files first (read fresh, a renewed token counts right
 * away; an encrypted `Password` decrypted on Windows), then after a 401 the credential plugins (the Azure Artifacts Credential
 * Provider), whose tokens are kept in memory only.
 */
export class NuGetCredentialManager {
    /**
     * The `Authorization: Basic` value for the source: its NuGet.Config credentials, else a token a credential plugin gave.
     * None for an `http://` source: credentials it has are not sent unencrypted, and the user is told so.
     */
    public static async getSourceToken(source: PackageSource): Promise<string | undefined> {
        try {
            if (isUnencrypted(source.url)) {
                const credential = readSourceCredential(source.name, configStartDir());
                if (credential.kind !== 'none') {
                    void reportCredentialsNotSent(source, credential);
                }
                return undefined;
            }
            const configured = await configuredToken(readSourceCredential(source.name, configStartDir()), source.name);
            return configured ?? pluginTokens.get(sourceKey(source.url));
        } catch (error) {
            log.warn(`Failed to read credentials for ${source.name}:`, error);
            return undefined;
        }
    }

    /**
     * A request to a feed came back 401/403 with `sentToken`: the credentials to try once more, from the credential plugins
     * (never interactive), or undefined when there are none. The NuGet.Config's own credentials are not replaced: when the
     * feed rejects those, the user renews them.
     */
    public static async tokenAfterRejection(requestUrl: string, sentToken: string | undefined): Promise<string | undefined> {
        try {
            if (isUnencrypted(requestUrl)) {
                return undefined; // No credentials over http, so no credential plugin is asked for them either
            }
            const source = await sourceForUrl(requestUrl);
            if (!source || isUnencrypted(source.url)) {
                return undefined;
            }
            if (await configuredToken(readSourceCredential(source.name, configStartDir()), source.name)) {
                return undefined;
            }
            const key = sourceKey(source.url);
            const known = pluginTokens.get(key);
            if (known && known !== sentToken) {
                return known; // Another request already got a newer one
            }
            const isRetry = known !== undefined;
            if (!isRetry && Date.now() - (declined.get(key) ?? -Infinity) < DECLINED_MS) {
                return undefined;
            }
            const askKey = `${key}|${isRetry}`;
            let pending = asking.get(askKey);
            if (!pending) {
                pending = askForToken(source.url, isRetry, sentToken).finally(() => asking.delete(askKey));
                asking.set(askKey, pending);
            }
            return await pending;
        } catch (error) {
            log.warn('Asking the credential plugins failed:', error);
            return undefined;
        }
    }

    /** Whether a credential plugin is installed (the 401 message then offers Sign In) */
    public static hasCredentialPlugins(): boolean {
        return pluginFinder().length > 0;
    }

    /**
     * Signs in to the source through the credential plugins, allowed to ask the user (a dialog, a browser, a device code shown
     * through `onMessage`): only on the user's request. True when a plugin gave credentials.
     */
    public static async signIn(source: PackageSource, options: Pick<AskOptions, 'onMessage' | 'cancel'> = {}): Promise<boolean> {
        if (isUnencrypted(source.url)) {
            return false;
        }
        const key = sourceKey(source.url);
        const credentials = await askPlugins(pluginFinder(), { uri: source.url, isRetry: pluginTokens.has(key), nonInteractive: false, canShowDialog: true },
            { ...options, idleTimeoutMs: 10 * 60 * 1000 });
        if (!credentials) {
            return false;
        }
        pluginTokens.set(key, basic(credentials.username, credentials.password));
        declined.delete(key);
        return true;
    }

    /** Tests: where the plugins come from, and a fresh start */
    public static resetForTests(finder: () => CredentialPlugin[] = () => findCredentialPlugins()): void {
        pluginFinder = finder;
        pluginTokens.clear();
        declined.clear();
        asking.clear();
    }
}

/** The source's NuGet.Config credentials as the Basic value: a ClearTextPassword, or a Password NuGet can decrypt (Windows) */
async function configuredToken(credential: SourceCredential, sourceName: string): Promise<string | undefined> {
    if (credential.kind === 'encrypted') {
        const password = await decryptNuGetPassword(credential.encrypted);
        if (password === undefined) {
            log.debug(`The password for ${sourceName} in ${credential.file} is encrypted (Windows DPAPI) and can't be decrypted here`);
            return undefined;
        }
        return basic(credential.username ?? '', password);
    }
    return basicAuth(credential);
}

async function askForToken(url: string, isRetry: boolean, sentToken: string | undefined): Promise<string | undefined> {
    const key = sourceKey(url);
    const plugins = pluginFinder();
    if (plugins.length === 0) {
        declined.set(key, Date.now());
        return undefined;
    }
    const credentials = await askPlugins(plugins, { uri: url, isRetry, nonInteractive: true, canShowDialog: false });
    const token = credentials && basic(credentials.username, credentials.password);
    if (!token || token === sentToken) {
        pluginTokens.delete(key);
        declined.set(key, Date.now());
        log.info(`No credential plugin signed in to ${url} without asking`);
        return undefined;
    }
    pluginTokens.set(key, token);
    log.info(`A credential plugin gave credentials for ${url}`);
    return token;
}
