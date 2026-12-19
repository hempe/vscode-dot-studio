import { listsTool, temporaryDotnetTools } from '../../../../services/scaffolding/dotnetTool';

const LOCAL = `Package Id                       Version      Commands                  Manifest
--------------------------------------------------------------------------------------------------------------
dotnet-aspnet-codegenerator      10.0.3       dotnet-aspnet-codegenerator  /w/.config/dotnet-tools.json
dotnet-ef                        10.0.16      dotnet-ef                 /w/.config/dotnet-tools.json
`;

describe('listsTool', () => {
    it('finds the package id in the first column of `dotnet tool list`, ignoring case', () => {
        expect(listsTool(LOCAL, 'dotnet-aspnet-codegenerator')).toBe(true);
        expect(listsTool(LOCAL, 'Dotnet-EF')).toBe(true);
        expect(listsTool(LOCAL, 'dotnet-svcutil')).toBe(false);
        expect(listsTool(LOCAL, 'dotnet')).toBe(false);
    });
});

describe('temporaryDotnetTools', () => {
    it('installed: the local list (from the project folder up) or the global one', async () => {
        const calls: string[][] = [];
        const tools = temporaryDotnetTools((args) => {
            calls.push(args);
            return Promise.resolve({ code: 0, output: args.includes('--global') ? 'Package Id Version Commands\n-----\ndotnet-aspnet-codegenerator 10.0.3 dotnet-aspnet-codegenerator\n' : '' });
        }, () => true);
        expect(await tools.isInstalled('dotnet-aspnet-codegenerator', '/w/Web')).toBe(true);
        expect(calls).toEqual([['tool', 'list', '--local'], ['tool', 'list', '--global']]);
    });

    it('install: creates the tool manifest when the repository has none, then installs into it', async () => {
        const calls: { args: string[]; cwd: string }[] = [];
        const tools = temporaryDotnetTools((args, cwd) => { calls.push({ args, cwd }); return Promise.resolve({ code: 0, output: 'ok' }); }, () => false);
        expect((await tools.installLocal('dotnet-aspnet-codegenerator', '/w')).code).toBe(0);
        expect(calls).toEqual([
            { args: ['new', 'tool-manifest'], cwd: '/w' },
            { args: ['tool', 'install', '--local', 'dotnet-aspnet-codegenerator'], cwd: '/w' },
        ]);
    });

    it('install with a manifest: only the install; a failed manifest stops', async () => {
        const calls: string[][] = [];
        const withManifest = temporaryDotnetTools(args => { calls.push(args); return Promise.resolve({ code: 0, output: '' }); }, () => true);
        await withManifest.installLocal('dotnet-aspnet-codegenerator', '/w');
        expect(calls).toEqual([['tool', 'install', '--local', 'dotnet-aspnet-codegenerator']]);

        const failing = temporaryDotnetTools(() => Promise.resolve({ code: 1, output: 'no' }), () => false);
        expect(await failing.installLocal('dotnet-aspnet-codegenerator', '/w')).toEqual({ code: 1, output: 'no' });
    });
});
