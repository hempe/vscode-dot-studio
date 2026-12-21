import { isContainerCommand, readContainerProfile, readProjectContainerSettings } from './containerProfile';

describe('isContainerCommand', () => {
    it('is Visual Studio\'s Docker profile in any case, not the others', () => {
        expect(isContainerCommand('Docker')).toBe(true);
        expect(isContainerCommand('docker')).toBe(true);
        expect(isContainerCommand('Project')).toBe(false);
        expect(isContainerCommand('SdkContainer')).toBe(false);
        expect(isContainerCommand('DockerCompose')).toBe(false);
        expect(isContainerCommand(undefined)).toBe(false);
    });
});

describe('readContainerProfile', () => {
    const settings = (profile: Record<string, unknown>) => JSON.stringify({ profiles: { http: { commandName: 'Project' }, 'Container (Dockerfile)': profile } });

    it('reads the settings of Visual Studio\'s template profile', () => {
        const text = settings({
            commandName: 'Docker',
            launchBrowser: true,
            launchUrl: '{Scheme}://{ServiceHost}:{ServicePort}',
            environmentVariables: { ASPNETCORE_HTTPS_PORTS: '8081', ASPNETCORE_HTTP_PORTS: 8080 },
            publishAllPorts: true,
            useSSL: true,
        });

        expect(readContainerProfile(text, 'Container (Dockerfile)')).toEqual({
            name: 'Container (Dockerfile)',
            launchBrowser: true,
            launchUrl: '{Scheme}://{ServiceHost}:{ServicePort}',
            environmentVariables: { ASPNETCORE_HTTPS_PORTS: '8081', ASPNETCORE_HTTP_PORTS: '8080' },
            publishAllPorts: true,
            useSSL: true,
            httpPort: undefined,
            sslPort: undefined,
            commandLineArgs: undefined,
            workingDirectory: undefined,
            containerRunArguments: undefined,
            containerRunEnvironmentFiles: [],
        });
    });

    it('takes ports as numbers or text, and SSL from sslPort when useSSL is not given (as Visual Studio does)', () => {
        const profile = readContainerProfile(settings({ commandName: 'Docker', httpPort: '24051', sslPort: 44381 }), 'Container (Dockerfile)');

        expect(profile).toMatchObject({ httpPort: 24051, sslPort: 44381, useSSL: true, publishAllPorts: false, launchBrowser: false });
        expect(readContainerProfile(settings({ commandName: 'Docker', httpPort: 24051 }), 'Container (Dockerfile)')?.useSSL).toBe(false);
        expect(readContainerProfile(settings({ commandName: 'Docker', sslPort: 44381, useSSL: false }), 'Container (Dockerfile)')?.useSSL).toBe(false);
        expect(readContainerProfile(settings({ commandName: 'Docker', httpPort: 'abc' }), 'Container (Dockerfile)')?.httpPort).toBeUndefined();
    });

    it('reads the run arguments (and the older DockerfileRunArguments) and the environment files separated by semicolons', () => {
        const profile = readContainerProfile(settings({
            commandName: 'Docker', containerRunArguments: '--memory 512m', containerRunEnvironmentFiles: 'abc.env; xyz.env;',
            commandLineArgs: '--seed', workingDirectory: '/app/data',
        }), 'Container (Dockerfile)');

        expect(profile).toMatchObject({ containerRunArguments: '--memory 512m', containerRunEnvironmentFiles: ['abc.env', 'xyz.env'], commandLineArgs: '--seed', workingDirectory: '/app/data' });
        expect(readContainerProfile(settings({ commandName: 'Docker', DockerfileRunArguments: '-v x:/y' }), 'Container (Dockerfile)')?.containerRunArguments).toBe('-v x:/y');
    });

    it('is undefined for a profile that is not a Docker profile, a missing one and a malformed file', () => {
        expect(readContainerProfile(settings({ commandName: 'Docker' }), 'http')).toBeUndefined();
        expect(readContainerProfile(settings({ commandName: 'Docker' }), 'gone')).toBeUndefined();
        expect(readContainerProfile('{ "profiles": ', 'x')).toBeUndefined();
    });

    it('finds the profile by name in any case, as the launch profile lookup does', () => {
        expect(readContainerProfile(settings({ commandName: 'Docker' }), 'container (dockerfile)')?.name).toBe('Container (Dockerfile)');
    });
});

describe('readProjectContainerSettings', () => {
    it('reads the Container Tools properties of the project file, the newer names first', () => {
        const xml = `<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <DockerDefaultTargetOS>Linux</DockerDefaultTargetOS>
    <DockerfileContext>..\\..</DockerfileContext>
    <DockerfileFile>docker/App.Dockerfile</DockerfileFile>
    <DockerfileFastModeStage>debug</DockerfileFastModeStage>
    <ContainerFastModeStage>dev</ContainerFastModeStage>
    <DockerfileRunArguments>--cpus 2</DockerfileRunArguments>
  </PropertyGroup>
</Project>`;

        expect(readProjectContainerSettings(xml)).toEqual({ context: '..\\..', dockerfile: 'docker/App.Dockerfile', fastModeStage: 'dev', runArguments: '--cpus 2' });
    });

    it('is empty for a project without them', () => {
        expect(readProjectContainerSettings('<Project Sdk="Microsoft.NET.Sdk.Web"></Project>')).toEqual({});
    });
});
