import * as path from 'path';
import {
    appExecArgs, buildArgs, commandLine, containerEnvironment, containerName, containerPath, containerPorts, debuggerExecArgs, dockerfileStages,
    expandLaunchUrl, fastModeStage, hostPort, imageTag, portArguments, runArgs,
} from './containerCommands';
import { ContainerProfile } from './containerProfile';

const VS_DOCKERFILE = `# This stage is used when running from VS in fast mode (Default for Debug configuration)
FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS base
USER $APP_UID
WORKDIR /app
EXPOSE 8080
EXPOSE 8081

FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src

FROM build as publish
FROM base AS final
`;

const profile = (overrides: Partial<ContainerProfile> = {}): ContainerProfile => ({
    name: 'Container (Dockerfile)', launchBrowser: true, environmentVariables: {}, useSSL: false, publishAllPorts: true, containerRunEnvironmentFiles: [], ...overrides,
});

describe('the Dockerfile', () => {
    it('lists its named stages in order, in any case of AS, with --platform', () => {
        expect(dockerfileStages(VS_DOCKERFILE)).toEqual(['base', 'build', 'publish', 'final']);
        expect(dockerfileStages('FROM --platform=$BUILDPLATFORM node:20 AS web\nFROM scratch')).toEqual(['web']);
    });

    it('builds the stage the project names, else base, else the first named one, else the whole file', () => {
        expect(fastModeStage(VS_DOCKERFILE, 'final')).toBe('final');
        expect(fastModeStage(VS_DOCKERFILE)).toBe('base');
        expect(fastModeStage('FROM a AS runtime\nFROM b AS build')).toBe('runtime');
        expect(fastModeStage('FROM mcr.microsoft.com/dotnet/aspnet:8.0')).toBeUndefined();
    });

    it('takes the container ports from the profile\'s environment, else EXPOSE, else 80 and 443', () => {
        expect(containerPorts({ ASPNETCORE_HTTP_PORTS: '5000', ASPNETCORE_HTTPS_PORTS: '5001' }, VS_DOCKERFILE)).toEqual({ http: 5000, https: 5001 });
        expect(containerPorts({}, VS_DOCKERFILE)).toEqual({ http: 8080, https: 8081 });
        expect(containerPorts({ ASPNETCORE_URLS: 'https://+:7443;http://+:7080' }, '')).toEqual({ http: 7080, https: 7443 });
        expect(containerPorts({}, 'FROM x\nEXPOSE 8080/tcp')).toEqual({ http: 8080, https: 443 });
        expect(containerPorts({}, 'FROM x')).toEqual({ http: 80, https: 443 });
    });
});

describe('names', () => {
    it('names the image and the container after the project as Visual Studio does, in what Docker accepts', () => {
        expect(imageTag('WebApp')).toBe('webapp:dev');
        expect(imageTag('My Web.App+1')).toBe('my-web.app-1:dev');
        expect(containerName('WebApp')).toBe('WebApp');
        expect(containerName('My Web.App+1')).toBe('My_Web.App_1');
        expect(containerName('.hidden')).toBe('app_.hidden');
    });
});

describe('paths in the container', () => {
    it('maps the project folder to /app and the solution folder to /src', () => {
        const project = '/home/me/src/Shop/Web';
        const solution = '/home/me/src/Shop';
        expect(containerPath('/home/me/src/Shop/Web/bin/Debug/net8.0/Web.dll', project, solution)).toBe('/app/bin/Debug/net8.0/Web.dll');
        expect(containerPath('/home/me/src/Shop/artifacts/bin/Web/debug/Web.dll', project, solution)).toBe('/src/artifacts/bin/Web/debug/Web.dll');
        expect(containerPath('/home/me/src/Shop/Web', project, solution)).toBe('/app');
        expect(containerPath('/tmp/out/Web.dll', project, solution)).toBeUndefined();
    });

    it('maps Windows paths with forward slashes', () => {
        expect(containerPath('C:\\src\\Shop\\Web\\bin\\Debug\\net8.0\\Web.dll', 'C:\\src\\Shop\\Web', 'C:\\src\\Shop', path.win32)).toBe('/app/bin/Debug/net8.0/Web.dll');
    });
});

describe('command lines', () => {
    it('builds the fast mode stage with the Dockerfile and the context as single arguments', () => {
        expect(buildArgs({ dockerfile: '/home/me/my src/Web/Dockerfile', context: '/home/me/my src', stage: 'base', tag: 'web:dev' }))
            .toEqual(['build', '-f', '/home/me/my src/Web/Dockerfile', '--target', 'base', '-t', 'web:dev', '/home/me/my src']);
        expect(buildArgs({ dockerfile: 'Dockerfile', context: '.', tag: 'web:dev' })).toEqual(['build', '-f', 'Dockerfile', '-t', 'web:dev', '.']);
    });

    it('runs an idle container with the folders mounted, the environment, the ports and the extra arguments', () => {
        expect(runArgs({
            name: 'Web', tag: 'web:dev', projectDir: '/s/my app/Web', solutionDir: '/s/my app', debuggerDir: '/g/netcoredbg',
            environment: { ASPNETCORE_ENVIRONMENT: 'Development', GREETING: 'hello world; "quoted"' },
            ports: ['-P', '-p', '44381:8081'], environmentFiles: ['/s/my app/Web/a.env'], extraArguments: '--memory 512m --label "a b"',
        })).toEqual([
            'run', '-d', '--name', 'Web',
            '-v', '/s/my app/Web:/app', '-v', '/s/my app:/src/', '-v', '/g/netcoredbg:/remote_debugger:ro',
            '-e', 'ASPNETCORE_ENVIRONMENT=Development', '-e', 'GREETING=hello world; "quoted"',
            '--env-file', '/s/my app/Web/a.env',
            '-P', '-p', '44381:8081',
            '--memory', '512m', '--label', 'a b',
            '--entrypoint', 'tail', 'web:dev', '-f', '/dev/null',
        ]);
    });

    it('mounts the certificate and the user secrets read-only when given', () => {
        const args = runArgs({ name: 'Web', tag: 'web:dev', projectDir: '/p', solutionDir: '/p', environment: {}, ports: [], certificateDir: '/g/https', userSecretsDir: '/h/.microsoft/usersecrets' });
        expect(args).toEqual(expect.arrayContaining(['-v', '/g/https:/https:ro']));
        expect(args.join(' ')).toContain('-v /h/.microsoft/usersecrets:/home/app/.microsoft/usersecrets:ro -v /h/.microsoft/usersecrets:/root/.microsoft/usersecrets:ro');
        // the same folder is not mounted twice
        expect(args.filter(arg => arg === '/p:/app' || arg === '/p:/src/')).toEqual(['/p:/app']);
    });

    it('publishes the ports like Visual Studio: -P for publishAllPorts, httpPort and sslPort to the container\'s ports', () => {
        const ports = { http: 8080, https: 8081 };
        expect(portArguments(profile(), ports)).toEqual(['-P']);
        expect(portArguments(profile({ publishAllPorts: false, httpPort: 24051 }), ports)).toEqual(['-p', '24051:8080']);
        expect(portArguments(profile({ httpPort: 24051, sslPort: 44381, useSSL: true }), ports)).toEqual(['-P', '-p', '24051:8080', '-p', '44381:8081']);
        // without SSL the HTTPS port is not published
        expect(portArguments(profile({ publishAllPorts: false, sslPort: 44381, useSSL: false }), ports)).toEqual([]);
    });

    it('starts the debugger and the app through exec, the arguments kept apart', () => {
        expect(debuggerExecArgs('Web')).toEqual(['exec', '-i', 'Web', '/remote_debugger/netcoredbg', '--interpreter=vscode']);
        expect(appExecArgs('Web', '/app', '/app/bin/Debug/net8.0/Web.dll', ['--name', 'a b']))
            .toEqual(['exec', '-i', '-w', '/app', 'Web', 'dotnet', '/app/bin/Debug/net8.0/Web.dll', '--name', 'a b']);
    });

    it('shows a command line that can be pasted into a shell', () => {
        expect(commandLine('docker', ['run', '-e', 'A=hello world', '-e', 'B=it\'s', 'web:dev'], 'linux'))
            .toBe('docker run -e \'A=hello world\' -e \'B=it\'\\\'\'s\' web:dev');
        expect(commandLine('podman', ['build', '-f', 'C:\\my src\\Dockerfile', '-e', 'A="x"', ''], 'win32'))
            .toBe('podman build -f "C:\\my src\\Dockerfile" -e "A=\\"x\\"" ""');
    });
});

describe('the environment of the container', () => {
    it('is Visual Studio\'s for fast mode, under the profile\'s own', () => {
        expect(containerEnvironment(profile({ environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Staging', X: '1' } }), { http: 8080, https: 8081 }))
            .toEqual({ ASPNETCORE_ENVIRONMENT: 'Staging', ASPNETCORE_LOGGING__CONSOLE__DISABLECOLORS: 'true', X: '1' });
    });

    it('with SSL: the HTTPS port and the exported certificate', () => {
        expect(containerEnvironment(profile({ useSSL: true }), { http: 8080, https: 8081 }, { file: 'Web.pfx', password: 'pw' })).toEqual({
            ASPNETCORE_ENVIRONMENT: 'Development',
            ASPNETCORE_LOGGING__CONSOLE__DISABLECOLORS: 'true',
            ASPNETCORE_HTTPS_PORTS: '8081',
            ASPNETCORE_Kestrel__Certificates__Default__Path: '/https/Web.pfx',
            ASPNETCORE_Kestrel__Certificates__Default__Password: 'pw',
        });
        // the profile's URLs win
        expect(containerEnvironment(profile({ useSSL: true, environmentVariables: { ASPNETCORE_URLS: 'https://+:443' } }), { http: 80, https: 443 }).ASPNETCORE_HTTPS_PORTS).toBeUndefined();
    });
});

describe('the browser', () => {
    it('fills Visual Studio\'s tokens of launchUrl, and a relative launchUrl goes after the service\'s address', () => {
        expect(expandLaunchUrl('{Scheme}://{ServiceHost}:{ServicePort}/swagger', { scheme: 'https', port: 32769 })).toBe('https://localhost:32769/swagger');
        expect(expandLaunchUrl(undefined, { scheme: 'http', port: 32768 })).toBe('http://localhost:32768');
        expect(expandLaunchUrl('weatherforecast', { scheme: 'http', port: 32768 })).toBe('http://localhost:32768/weatherforecast');
    });

    it('reads the host port from `docker port` and `podman port`', () => {
        expect(hostPort('0.0.0.0:32768\n[::]:32768\n')).toBe(32768);
        expect(hostPort('[::]:40001\n')).toBe(40001);
        expect(hostPort('')).toBeUndefined();
    });
});
