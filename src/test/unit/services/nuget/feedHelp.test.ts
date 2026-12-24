import { feedHelp } from '../../../../services/nuget/feedHelp';

describe('feedHelp', () => {
    it('Azure DevOps: a token for the manager; the credential provider only for restore and the build', () => {
        const help = feedHelp('https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json');
        expect(help.provider).toBe('Azure DevOps');
        expect(help.tokenUrl).toBe('https://dev.azure.com/contoso/_usersSettings/tokens');
        // The manager talks to the feed itself and runs no credential provider: offering it as the fix for the manager's 401 was wrong
        expect(help.steps).toContain('Or, without a stored token: the Azure Artifacts Credential Provider signs in dotnet restore, the build and the NuGet manager (Sign In, when it has no saved sign-in).');
        expect(help.steps.join(' ')).not.toMatch(/^Alternative/m);
    });
});
