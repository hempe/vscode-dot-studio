/** Azure Resource Manager; Kudu takes a token for it too */
export const AZURE_SCOPES = ['https://management.azure.com/.default'];
const ARM_RESOURCE = 'https://management.azure.com/';

/** An access token for ARM and Kudu, the account it is of, and where it came from */
export interface AzureToken {
    readonly token: string;
    readonly account: string;
    readonly source: 'vscode' | 'azureCli';
}

/** VS Code's authentication and a process runner (stand-ins in tests) */
export interface AuthDeps {
    getSession(scopes: string[], options: { silent?: boolean; createIfNone?: boolean }): Promise<{ accessToken: string; account: { label: string } } | undefined>;
    /** Runs a program, resolves with its output; rejects when it fails */
    exec(command: string, args: string[]): Promise<string>;
}

/** The account a token is of (its `upn`, `preferred_username` or `unique_name` claim) */
export function accountOfToken(token: string): string | undefined {
    try {
        const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
        return claims.upn ?? claims.preferred_username ?? claims.unique_name ?? claims.email;
    } catch {
        return undefined;
    }
}

async function vscodeSession(deps: AuthDeps, options: { silent?: boolean; createIfNone?: boolean }): Promise<AzureToken | undefined> {
    try {
        const session = await deps.getSession(AZURE_SCOPES, options);
        return session ? { token: session.accessToken, account: session.account.label, source: 'vscode' } : undefined;
    } catch {
        // No Microsoft account provider (a VS Code build without it), or the sign-in was cancelled
        return undefined;
    }
}

/** `az account get-access-token`: the Azure CLI's sign-in, when it is installed and signed in */
async function azureCliToken(deps: AuthDeps, subscriptionId?: string): Promise<AzureToken | undefined> {
    try {
        const output = await deps.exec('az', ['account', 'get-access-token', '--resource', ARM_RESOURCE, '--output', 'json', ...(subscriptionId ? ['--subscription', subscriptionId] : [])]);
        const token = JSON.parse(output)?.accessToken;
        return typeof token === 'string' && token ? { token, account: accountOfToken(token) ?? 'Azure CLI', source: 'azureCli' } : undefined;
    } catch {
        return undefined;
    }
}

/**
 * A token for Azure, without another extension: VS Code's Microsoft account when it is already signed in for Azure, then the
 * Azure CLI's sign-in, then (`interactive`) VS Code's Microsoft sign-in. Kept in memory only, never written anywhere
 */
export async function azureToken(deps: AuthDeps, options: { interactive: boolean; subscriptionId?: string }): Promise<AzureToken | undefined> {
    return await vscodeSession(deps, { silent: true })
        ?? await azureCliToken(deps, options.subscriptionId)
        ?? (options.interactive ? await vscodeSession(deps, { createIfNone: true }) : undefined);
}
