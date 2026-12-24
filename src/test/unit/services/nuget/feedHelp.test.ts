import { feedHelp } from '../../../../services/nuget/feedHelp';

describe('feedHelp', () => {
    it('Azure DevOps: a token for the manager; the credential provider only for restore and the build', () => {
        const help = feedHelp('https://pkgs.dev.azure.com/contoso/_packaging/main/nuget/v3/index.json');
        expect(help.provider).toBe('Azure DevOps');
        expect(help.tokenUrl).toBe('https://dev.azure.com/contoso/_usersSettings/tokens');
        // The manager talks to the feed itself and runs no credential provider: offering it as the fix for the manager's 401 was wrong
        expect(help.steps).toContain('The Azure Artifacts Credential Provider signs dotnet restore and the build in without a stored token, but not the NuGet manager\'s search and update checks.');
        expect(help.steps.join(' ')).not.toMatch(/^Alternative/m);
    });
});
