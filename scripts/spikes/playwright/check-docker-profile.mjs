// docs/run-and-debug.md#docker-launch-profiles: Visual Studio's Docker launch profile (`"commandName": "Docker"`) in the real VS Code.
// A small web project with Visual Studio's Dockerfile (its base stage sets SHINOBI_WHERE=container) is added to the sample; the project is
// named shinobi-check-web, so its image (shinobi-check-web:dev) and container (shinobi-check-web) are the check's own and removed at the end.
// Needs Docker or Podman running Linux containers: without one (and on Windows, whose runners run no Linux containers) it says SKIP.
// - Set as Startup Project offers the Docker profile next to the Project one; the status bar names it
// - F5 builds the image and starts the container (Docker, else Podman), the app answers on the profile's httpPort, a breakpoint in
//   Program.cs hits for a request (the debugger runs in the container), the answer after Continue comes from the container with the
//   profile's environment (a value with spaces, a semicolon and quotes arrives as written)
// - the browser opens at launchUrl with the host's port ({Scheme}://{ServiceHost}:{ServicePort}/hello)
// - Stop removes the container
// - Ctrl+F5 runs it without the debugger (the breakpoint does not stop it); Stop removes the container
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, settle, check, part, runCommand, screenshotFailure, contextMenu, pickQuick, quickItems, expandPath } from './lib.mjs';
import { cursorAt } from './lib-refactor.mjs';

const PROJECT = 'shinobi-check-web';
const GREETING = 'hello world; "quoted"';

/** docker, else podman, that runs Linux containers; undefined when neither does */
function containerTool() {
    for (const tool of ['docker', 'podman']) {
        try {
            const os = execFileSync(tool, ['info', '--format', tool === 'docker' ? '{{.OSType}}' : '{{.Host.OS}}'], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
            if (os === 'linux') return tool;
            console.log(`note: ${tool} runs ${os} containers, not Linux ones`);
        } catch { /* not installed or not running */ }
    }
    return undefined;
}

if (process.platform === 'win32') {
    console.log('SKIP  check-docker-profile.mjs: Windows runners run no Linux containers');
    process.exit(0);
}
const tool = containerTool();
if (!tool) {
    console.log('SKIP  check-docker-profile.mjs: neither Docker nor Podman runs Linux containers here');
    process.exit(0);
}
console.log(`engine: ${tool}`);

const freePort = () => new Promise(resolve => { const server = createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); }); });
const httpPort = await freePort();
const url = `http://localhost:${httpPort}/hello`;
const engine = (...args) => { try { return execFileSync(tool, args, { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
const containerExists = () => engine('ps', '-a', '--filter', `name=^${PROJECT}$`, '--format', '{{.Names}}').trim() === PROJECT;
const containerRuns = () => engine('ps', '--filter', `name=^${PROJECT}$`, '--format', '{{.Names}}').trim() === PROJECT;
const baseImage = 'mcr.microsoft.com/dotnet/aspnet:10.0';
const hadBaseImage = engine('image', 'inspect', baseImage) !== '';

const files = {
    [`${PROJECT}/${PROJECT}.csproj`]: `<Project Sdk="Microsoft.NET.Sdk.Web">

  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
    <DockerDefaultTargetOS>Linux</DockerDefaultTargetOS>
  </PropertyGroup>

</Project>
`,
    [`${PROJECT}/Program.cs`]: `var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();

app.MapGet("/hello", () =>
{
    var where = Environment.GetEnvironmentVariable("SHINOBI_WHERE") ?? "host";
    return $"{where}|{Environment.GetEnvironmentVariable("GREETING")}";
});

app.Run();
`,
    // Visual Studio's Dockerfile for .NET 10, with a marker in the base stage (what fast mode runs)
    [`${PROJECT}/Dockerfile`]: `# This stage is used when running from VS in fast mode (Default for Debug configuration)
FROM ${baseImage} AS base
USER $APP_UID
WORKDIR /app
ENV SHINOBI_WHERE=container
EXPOSE 8080
EXPOSE 8081

# This stage is used to build the service project
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
ARG BUILD_CONFIGURATION=Release
WORKDIR /src
COPY ["${PROJECT}/${PROJECT}.csproj", "${PROJECT}/"]
RUN dotnet restore "./${PROJECT}/${PROJECT}.csproj"
COPY . .
WORKDIR "/src/${PROJECT}"
RUN dotnet build "./${PROJECT}.csproj" -c $BUILD_CONFIGURATION -o /app/build

FROM build AS publish
ARG BUILD_CONFIGURATION=Release
RUN dotnet publish "./${PROJECT}.csproj" -c $BUILD_CONFIGURATION -o /app/publish /p:UseAppHost=false

FROM base AS final
WORKDIR /app
COPY --from=publish /app/publish .
ENTRYPOINT ["dotnet", "${PROJECT}.dll"]
`,
    [`${PROJECT}/Properties/launchSettings.json`]: JSON.stringify({
        profiles: {
            http: { commandName: 'Project', applicationUrl: 'http://localhost:5299', environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' } },
            'Container (Dockerfile)': {
                commandName: 'Docker',
                launchBrowser: true,
                launchUrl: '{Scheme}://{ServiceHost}:{ServicePort}/hello',
                environmentVariables: { ASPNETCORE_HTTP_PORTS: '8080', GREETING },
                publishAllPorts: true,
                httpPort,
            },
        },
    }, null, 2),
};

const ws = prepareWorkspace({ 'shinobi.debug.console': 'internalConsole' }, files);
execFileSync('dotnet', ['sln', 'Contoso.slnx', 'add', `${PROJECT}/${PROJECT}.csproj`], { cwd: ws.folder, stdio: 'ignore' });
execFileSync('dotnet', ['restore', `${PROJECT}/${PROJECT}.csproj`], { cwd: ws.folder, stdio: 'ignore' });
// The browser: a fake xdg-open first in PATH that writes down what it was asked to open
const bin = join(ws.work, 'bin');
const opened = join(ws.work, 'opened.txt');
mkdirSync(bin, { recursive: true });
writeFileSync(join(bin, 'xdg-open'), `#!/bin/sh\necho "$@" >> '${opened}'\n`);
chmodSync(join(bin, 'xdg-open'), 0o755);
process.env.PATH = `${bin}:${process.env.PATH}`;
process.env.DBUS_SESSION_BUS_ADDRESS = 'disabled:';

const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
const waitFor = async (condition, seconds) => {
    for (let i = 0; i < seconds * 2; i++) {
        if (await condition()) return true;
        await win.waitForTimeout(500);
    }
    return false;
};
/** The answer of the app, or undefined (no answer within the time) */
const get = (seconds = 3) => fetch(url, { signal: AbortSignal.timeout(seconds * 1000) }).then(r => r.text(), () => undefined);
const paused = async () => await win.locator('.debug-toolbar .codicon-debug-continue').isVisible().catch(() => false)
    && await win.locator('.monaco-editor .debug-top-stack-frame-line').count() > 0;
const stop = async () => {
    const button = win.locator('.debug-toolbar .codicon-debug-stop').first();
    if (await button.isVisible().catch(() => false)) await button.click(); else await win.keyboard.press('Shift+F5');
};

try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);

    await part('Set as Startup Project offers the Docker profile', async () => {
        await expandPath(win, tree, ['Contoso']);
        await contextMenu(win, tree, PROJECT, ['Set as Startup Project']);
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 15000 });
        const labels = (await quickItems(win)).map(item => item.label ?? item);
        check('the profiles offered are http and Container (Dockerfile)', JSON.stringify(labels).includes('http') && JSON.stringify(labels).includes('Container (Dockerfile)'), JSON.stringify(labels));
        await pickQuick(win, /^Container \(Dockerfile\)/);
        const item = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
        const text = async () => (await item.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        check(`the status bar says "${PROJECT}: Container (Dockerfile)"`, await waitFor(async () => await text() === `${PROJECT}: Container (Dockerfile)`, 30), await text());
    });

    await part('F5 debugs the app in the container', async () => {
        await cursorAt(win, ws, `${PROJECT}/Program.cs`, 'var where', 0);
        await win.keyboard.press('F9');
        await win.waitForTimeout(800);
        await runCommand(win, 'Debug: Start Debugging');
        // The image's base stage (a pull the first time), the build on the host, the container, the debugger's download
        const running = await waitFor(async () => containerRuns(), 600);
        check(`F5 started the container ${PROJECT} (${tool})`, running);
        if (!running) { await screenshotFailure(win); return; }
        // The request waits at the breakpoint
        let answer;
        const request = (async () => { for (let i = 0; i < 120 && answer === undefined; i++) { answer = await get(120); if (answer === undefined) await new Promise(r => setTimeout(r, 1000)); } })();
        const stopped = await waitFor(paused, 240);
        if (!stopped) await screenshotFailure(win);
        check('the breakpoint in Program.cs hit for a request (the debugger in the container)', stopped);
        if (stopped) await win.locator('.debug-toolbar .codicon-debug-continue').first().click();
        await Promise.race([request, new Promise(r => setTimeout(r, 120000))]);
        check(`after Continue the app answered from the container with the profile's environment: container|${GREETING}`, answer === `container|${GREETING}`, String(answer));
        let url_ = '';
        const browser = await waitFor(() => existsSync(opened) && (url_ = readFileSync(opened, 'utf8')).includes(url), 30);
        check(`the browser opened ${url}`, browser, url_);
    });

    await part('Stop removes the container', async () => {
        await stop();
        check('the container is gone', await waitFor(async () => !containerExists(), 60));
    });

    await part('Ctrl+F5 runs it in the container without the debugger', async () => {
        await runCommand(win, 'Debug: Run Without Debugging');
        const running = await waitFor(async () => containerRuns(), 300);
        check('Ctrl+F5 started the container', running);
        let answer;
        await waitFor(async () => (answer = await get(3)) !== undefined, 120);
        check('the app answered without stopping at the breakpoint', answer === `container|${GREETING}`, String(answer));
        await stop();
        check('Stop removed the container', await waitFor(async () => !containerExists(), 60));
    });
} finally {
    await app.close();
    engine('rm', '-f', PROJECT);
    engine('rmi', '-f', `${PROJECT}:dev`);
    if (!hadBaseImage) engine('rmi', baseImage);
}
