import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ContainerStartError, startContainer } from './containerStart';

describe('startContainer', () => {
    let solutionDir: string;
    let projectPath: string;
    beforeEach(() => {
        solutionDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'container start-')));
        fs.mkdirSync(path.join(solutionDir, 'Web', 'Properties'), { recursive: true });
        projectPath = path.join(solutionDir, 'Web', 'Web.csproj');
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>');
        fs.writeFileSync(path.join(solutionDir, 'Web', 'Dockerfile'), 'FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS base\nWORKDIR /app\nEXPOSE 8080\nEXPOSE 8081\nFROM base AS final\n');
        fs.writeFileSync(path.join(solutionDir, 'Web', 'Properties', 'launchSettings.json'), JSON.stringify({
            profiles: {
                http: { commandName: 'Project' },
                'Container (Dockerfile)': { commandName: 'Docker', launchBrowser: true, publishAllPorts: true, useSSL: true, environmentVariables: { ASPNETCORE_HTTP_PORTS: '8080', ASPNETCORE_HTTPS_PORTS: '8081' } },
            },
        }));
    });
    afterEach(() => fs.rmSync(solutionDir, { recursive: true, force: true }));

    const engineCalls = () => {
        const calls: string[][] = [];
        return { calls, run: async (args: string[]) => { calls.push(args); } };
    };

    it('builds the base stage from the solution folder, removes an old container and starts an idle one, debugger and certificate mounted', async () => {
        const { calls, run } = engineCalls();
        const started = await startContainer({
            engine: 'podman', projectPath, solutionDir, profileName: 'Container (Dockerfile)', debuggerDir: '/g/netcoredbg',
            certificate: { dir: '/g/https', file: 'Web.pfx', password: 'secret' },
        }, run);

        expect(calls[0]).toEqual(['build', '-f', path.join(solutionDir, 'Web', 'Dockerfile'), '--target', 'base', '-t', 'web:dev', solutionDir]);
        expect(calls[1]).toEqual(['rm', '-f', 'Web']);
        expect(calls[2].slice(0, 4)).toEqual(['run', '-d', '--name', 'Web']);
        expect(calls[2]).toEqual(expect.arrayContaining([
            `${path.join(solutionDir, 'Web')}:/app`, `${solutionDir}:/src/`, '/g/netcoredbg:/remote_debugger:ro', '/g/https:/https:ro',
            'ASPNETCORE_Kestrel__Certificates__Default__Path=/https/Web.pfx', '-P',
        ]));
        expect(started).toMatchObject({ engine: 'podman', name: 'Web', ports: { http: 8080, https: 8081 }, https: true });
    });

    it('starts with HTTP only when the certificate could not be exported', async () => {
        const { calls, run } = engineCalls();
        const started = await startContainer({ engine: 'docker', projectPath, solutionDir, profileName: 'Container (Dockerfile)' }, run);

        expect(started.https).toBe(false);
        expect(calls[2].join(' ')).not.toContain('Kestrel__Certificates');
        expect(calls[2]).not.toContain('/remote_debugger:ro');
    });

    it('takes the Dockerfile, its context and the stage from the project file', async () => {
        fs.writeFileSync(projectPath, '<Project><PropertyGroup><DockerfileFile>build\\Web.Dockerfile</DockerfileFile><DockerfileContext>.</DockerfileContext><ContainerFastModeStage>dev</ContainerFastModeStage></PropertyGroup></Project>'.replace('build\\', `build${path.sep}`));
        fs.mkdirSync(path.join(solutionDir, 'Web', 'build'));
        fs.writeFileSync(path.join(solutionDir, 'Web', 'build', 'Web.Dockerfile'), 'FROM x AS base\nFROM x AS dev\n');
        const { calls, run } = engineCalls();

        await startContainer({ engine: 'docker', projectPath, solutionDir, profileName: 'Container (Dockerfile)' }, run);

        expect(calls[0]).toEqual(['build', '-f', path.join(solutionDir, 'Web', 'build', 'Web.Dockerfile'), '--target', 'dev', '-t', 'web:dev', path.join(solutionDir, 'Web')]);
    });

    it('says what is missing: the profile, the Dockerfile; and which step failed', async () => {
        const { run } = engineCalls();
        await expect(startContainer({ engine: 'docker', projectPath, solutionDir, profileName: 'http' }, run)).rejects.toMatchObject({ reason: 'noProfile' });

        fs.rmSync(path.join(solutionDir, 'Web', 'Dockerfile'));
        await expect(startContainer({ engine: 'docker', projectPath, solutionDir, profileName: 'Container (Dockerfile)' }, run)).rejects.toMatchObject({ reason: 'noDockerfile' });

        fs.writeFileSync(path.join(solutionDir, 'Web', 'Dockerfile'), 'FROM x AS base\n');
        const failing = async (args: string[]) => { if (args[0] === 'build') throw new Error('exit code 1'); };
        const error = await startContainer({ engine: 'docker', projectPath, solutionDir, profileName: 'Container (Dockerfile)' }, failing).catch(e => e);
        expect(error).toBeInstanceOf(ContainerStartError);
        expect(error.reason).toBe('build');
    });
});
