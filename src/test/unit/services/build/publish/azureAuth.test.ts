import { describe, expect, it, vi, type Mock } from "vitest";
import { accountOfToken, AZURE_SCOPES, AuthDeps, azureToken } from '../../../../../services/build/publish/azureAuth';

/** A token as Entra issues it: header.payload.signature, base64url */
const jwt = (claims: Record<string, unknown>) => `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;

function deps(overrides: Partial<AuthDeps> = {}): AuthDeps & { getSession: Mock; exec: Mock } {
    return {
        getSession: vi.fn(async () => undefined),
        exec: vi.fn(async () => { throw new Error('az: command not found'); }),
        ...overrides,
    } as any;
}

describe('Azure sign-in', () => {
    it('names the account of a token (upn, else preferred_username, else unique_name)', () => {
        expect(accountOfToken(jwt({ upn: 'ana@contoso.com' }))).toBe('ana@contoso.com');
        expect(accountOfToken(jwt({ preferred_username: 'bo@contoso.com' }))).toBe('bo@contoso.com');
        expect(accountOfToken(jwt({ unique_name: 'live.com#cy@outlook.com' }))).toBe('live.com#cy@outlook.com');
        expect(accountOfToken('not a token')).toBeUndefined();
    });

    it('takes VS Code\'s Microsoft account first when it is signed in for Azure, without asking', async () => {
        const d = deps({ getSession: vi.fn(async () => ({ accessToken: 'VS', account: { label: 'ana@contoso.com' } })) });
        expect(await azureToken(d, { interactive: false })).toEqual({ token: 'VS', account: 'ana@contoso.com', source: 'vscode' });
        expect(d.getSession).toHaveBeenCalledWith(AZURE_SCOPES, { silent: true });
        expect(d.exec).not.toHaveBeenCalled();
        expect(AZURE_SCOPES).toEqual(['https://management.azure.com/.default']);
    });

    it('then the Azure CLI when it is signed in, for the profile\'s subscription', async () => {
        const token = jwt({ upn: 'ana@contoso.com' });
        const d = deps({ exec: vi.fn(async () => JSON.stringify({ accessToken: token, subscription: 's1', tenant: 't1' })) });
        expect(await azureToken(d, { interactive: false, subscriptionId: 's1' })).toEqual({ token, account: 'ana@contoso.com', source: 'azureCli' });
        expect(d.exec).toHaveBeenCalledWith('az', ['account', 'get-access-token', '--resource', 'https://management.azure.com/', '--output', 'json', '--subscription', 's1']);
    });

    it('asks to sign in to the Microsoft account in VS Code only when that is allowed and nothing else is signed in', async () => {
        const d = deps();
        expect(await azureToken(d, { interactive: false })).toBeUndefined();
        expect(d.getSession).toHaveBeenCalledTimes(1);
        d.getSession.mockImplementation(async (_scopes: string[], options: { createIfNone?: boolean }) =>
            options.createIfNone ? { accessToken: 'NEW', account: { label: 'ana@contoso.com' } } : undefined);
        expect(await azureToken(d, { interactive: true })).toEqual({ token: 'NEW', account: 'ana@contoso.com', source: 'vscode' });
        expect(d.getSession).toHaveBeenLastCalledWith(AZURE_SCOPES, { createIfNone: true });
    });

    it('goes on when VS Code has no Microsoft account provider, or the CLI answers nonsense', async () => {
        const d = deps({
            getSession: vi.fn(async () => { throw new Error('No authentication provider \'microsoft\' is currently registered.'); }),
            exec: vi.fn(async () => 'Please run \'az login\' to setup account.'),
        });
        expect(await azureToken(d, { interactive: false })).toBeUndefined();
    });
});
