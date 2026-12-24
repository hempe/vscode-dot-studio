// docs/publish.md, "Container registry" (the sample's Shop.Web): New profile > Target > Container registry with "Save as a .tar.gz file instead"
// creates ContainerProfile.pubxml in Visual Studio's shape; Publish builds the image with the .NET SDK into bin/container/shop-web.tar.gz (an image
// archive with a manifest.json; no Docker needed, only access to mcr.microsoft.com for the base image); the tab opens again with the same settings.
// A Dockerfile profile (Visual Studio's Docker build) is refused with its own text. Push to a local registry: only where docker or podman can run
// a Linux container (registry:2 on a free port, removed at the end); skipped with a note otherwise (Windows runners, machines without either), or
// with CONTAINER_PUSH=0.
// A console app (Shop.Cli, added to the sample): the field checks (registry, image name, tag), a custom image name, tag and base image in the
// profile and the image, the EnableSdkContainerSupport question (Cancel, a read-only project file, Add and Publish), Open folder; a push to a
// port where nothing listens fails with the docker login hint. With docker or podman also: Copy image name, Load into the local Docker.
import { chmodSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, contextMenu, findFrame, part, settle, check, sh, modal, waitForToast, clearToasts, terminalText, appFramework } from './lib.mjs';
import { checkEventually } from './expect.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();
// The base image of the app's .NET (aspnet:11.0 for net11.0)
const baseTag = tfm.slice(3);

/** The names in a tar archive (gzipped or not: the SDK names it .tar.gz but writes a plain tar), read without any tool */
function tarNames(file) {
    let data = readFileSync(file);
    if (data[0] === 0x1f && data[1] === 0x8b) data = gunzipSync(data);
    const names = [];
    for (let offset = 0; offset + 512 <= data.length;) {
        const header = data.subarray(offset, offset + 512);
        if (header.every(byte => byte === 0)) break;
        const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
        const size = parseInt(header.subarray(124, 136).toString('utf8').replace(/\0.*$/s, '').trim() || '0', 8);
        names.push(name);
        offset += 512 + Math.ceil(size / 512) * 512;
    }
    return names;
}

/** docker, else podman, that can run a Linux container; undefined when neither can */
function containerTool() {
    if (process.env.CONTAINER_PUSH === '0') return undefined;
    for (const tool of ['docker', 'podman']) {
        try {
            const os = execFileSync(tool, ['info', '--format', tool === 'docker' ? '{{.OSType}}' : '{{.Host.OS}}'], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
            if (os === 'linux') return tool;
            console.log(`note: ${tool} runs ${os} containers, not Linux ones`);
        } catch { /* not installed or not running */ }
    }
    return undefined;
}

const freePort = () => new Promise(resolve => { const server = createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); }); });

const tool = containerTool();
const port = tool ? await freePort() : 0;
const registryName = `shinobi-pw-registry-${process.pid}`;
// The image Load puts into the local Docker or Podman, removed at the end
const localImage = `shinobi-pw-local-${process.pid}`;
let imageLoaded = false;
// The registry speaks plain HTTP: the SDK accepts that on localhost without DOTNET_CONTAINER_INSECURE_REGISTRIES (checked with SDK 10.0.114)

// A console app (Microsoft.NET.Sdk, no EnableSdkContainerSupport) next to the sample's projects
const cliProject = `<Project Sdk="Microsoft.NET.Sdk">

  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>${tfm}</TargetFramework>
  </PropertyGroup>

</Project>
`;
const ws = prepareWorkspace({}, { 'src/Shop.Cli/Shop.Cli.csproj': cliProject, 'src/Shop.Cli/Program.cs': 'System.Console.WriteLine("Shop.Cli");\n' });
const added = await sh(ws, 'dotnet sln Contoso.slnx add src/Shop.Cli/Shop.Cli.csproj 2>&1');
check('(Shop.Cli is added to the solution)', /added|Added/.test(added), added);
const cliDir = join(ws.folder, 'src/Shop.Cli');
const cliFile = join(cliDir, 'Shop.Cli.csproj');
const projectDir = join(ws.folder, 'src/Shop.Web');
const profiles = join(projectDir, 'Properties/PublishProfiles');
const { app, win } = await launch(ws);
let registryStarted = false;
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 20) => { for (let i = 0; i < seconds * 2; i++) { if (await Promise.resolve().then(fn).catch(() => false)) return true; await win.waitForTimeout(500); } return false; };
    await expandPath(win, tree, ['Contoso', 'src']);
    await settle(win, tree);
    let panel;
    const open = async () => {
        await contextMenu(win, tree, 'Shop.Web', ['Publish...']);
        panel = await findFrame(win, /Publish Shop\.Web/, 40);
        return panel;
    };
    // Closes the tab with its close button, not Ctrl+W: in CI run 50547029995 the tab closed but keyboard.press never returned, most
    // likely because the key went into the publish webview, which the close took away between key down and key up
    const reopen = async () => {
        const tab = win.locator('.tabs-container .tab').filter({ hasText: /Publish:? Shop\.Web/ }).first();
        await tab.hover();
        await tab.locator('.tab-actions .action-label').first().click();
        await tab.waitFor({ state: 'detached', timeout: 10000 });
        await win.waitForTimeout(400);
        await open();
    };
    const body = async () => (await panel.locator('body').innerText()).replace(/\s+/g, ' ');
    const pick = async (locator, option) => { await locator.click(); await panel.getByRole('option', { name: option, exact: true }).click(); await win.waitForTimeout(400); }; // deliberate: lets the option list close after a pick (input); the checks after a pick wait for their state
    const summary = async () => Object.fromEntries(await panel.locator('.summary dt').evaluateAll(dts => dts.map(dt => [dt.textContent, dt.nextElementSibling?.textContent])));
    const xml = file => existsSync(file) ? readFileSync(file, 'utf8') : '';

    await part('a container image saved as .tar.gz', async () => {
        check('Publish... opens the tab', !!await open());
        await pick(panel.locator('#new-target'), 'Container registry');
        await checkEventually('Target > Container registry shows the container settings', body, text => /Publish to a container registry/.test(text), { detail: text => text.slice(0, 300) });
        await checkEventually('the image name shows the default, shop-web', () => panel.locator('#container-repository').getAttribute('placeholder', { timeout: 1000 }), placeholder => placeholder === 'shop-web');
        // A registry typed before the file option is turned on: greyed out, not saved, not in the image name
        await panel.locator('#container-registry').fill('localhost:5000');
        await panel.locator('#container-archive').check();
        await checkEventually('the file option starts with bin/container/ and turns the registry off',
            async () => ({ path: await panel.locator('#container-archive-path').inputValue({ timeout: 1000 }), registryOff: await panel.locator('#container-registry').isDisabled({ timeout: 1000 }) }),
            ({ path, registryOff }) => path === 'bin/container/' && registryOff);
        await pick(panel.locator('#container-runtime'), 'linux-x64');
        await panel.getByRole('button', { name: 'Finish' }).click();
        const file = join(profiles, 'ContainerProfile.pubxml');
        check('Finish creates ContainerProfile.pubxml in Visual Studio\'s shape', await until(() => /<WebPublishMethod>Container<\/WebPublishMethod>/.test(xml(file))
            && /<ContainerPublishMethod>NetSdk<\/ContainerPublishMethod>/.test(xml(file)) && /<ContainerArchiveOutputPath>bin\/container\/<\/ContainerArchiveOutputPath>/.test(xml(file))), xml(file));
        check('a .tar.gz profile saves no registry', !/RegistryUrl|<ContainerRegistry/.test(xml(file)), xml(file));
        check('the summary names the file', await until(async () => (await summary())['Image file']?.endsWith('shop-web.tar.gz')), JSON.stringify(await summary()));

        await panel.getByRole('button', { name: 'Publish', exact: true }).click();
        check('Publish ends with "Saved ... shop-web.tar.gz. Open folder"', await until(async () => /Saved .*shop-web\.tar\.gz\. Open folder/.test(await body()) || /Publish failed/.test(await body()), 480)
            && /Saved/.test(await body()), (await body()).slice(0, 500));
        const archive = join(projectDir, 'bin/container/shop-web.tar.gz');
        const names = existsSync(archive) ? tarNames(archive) : [];
        check('bin/container/shop-web.tar.gz is an image archive with a manifest.json', names.includes('manifest.json'), JSON.stringify(names.slice(0, 12)));

        await reopen();
        await until(async () => /Container image file/.test(await body()));
        const shown = await summary();
        check('opened again, it shows the same settings', shown['Target'] === 'Container image file (.tar.gz)' && shown['Image'] === 'shop-web:latest' && shown['Target runtime'] === 'linux-x64'
            && shown['Configuration'] === 'Release', JSON.stringify(shown));
        await panel.getByRole('button', { name: 'Show all settings' }).click();
        await checkEventually('Show all settings has the file option on',
            async () => ({ on: await panel.locator('#container-archive').isChecked({ timeout: 1000 }), path: await panel.locator('#container-archive-path').inputValue({ timeout: 1000 }) }),
            ({ on, path }) => on && path === 'bin/container/');
        await panel.locator('#container-tag').fill('1.0;latest');
        await panel.getByRole('button', { name: 'Save' }).click();
        check('Save writes several tags into ContainerImageTags', await until(() => /<ContainerImageTags>1\.0;latest<\/ContainerImageTags>/.test(xml(file)) && !/PublishImageTag/.test(xml(file))), xml(file));
    });

    await part('a Dockerfile profile is refused', async () => {
        mkdirSync(profiles, { recursive: true });
        // Visual Studio's Docker build from a Dockerfile (xpnas/inotify's registry.hub.docker.com_xpnas.pubxml)
        writeFileSync(join(profiles, 'Hub.pubxml'), `<Project ToolsVersion="4.0" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
  <PropertyGroup>
    <WebPublishMethod>Custom</WebPublishMethod>
    <DockerPublish>true</DockerPublish>
    <RegistryUrl>https://registry.hub.docker.com/xpnas</RegistryUrl>
    <UserName>xpnas</UserName>
    <PublishImageTag>latest</PublishImageTag>
    <PublishProvider>ContainerRegistry</PublishProvider>
    <LastUsedBuildConfiguration>Release</LastUsedBuildConfiguration>
    <LastUsedPlatform>Any CPU</LastUsedPlatform>
  </PropertyGroup>
</Project>
`);
        await reopen();
        await pick(panel.getByLabel('Publish profile'), 'Hub');
        check('it says the profile builds from a Dockerfile, which dotnet publish can\'t', await until(async () => /from a Dockerfile .*docker build or podman build/.test(await body())), (await body()).slice(0, 400));
        check('Publish is off', await panel.getByRole('button', { name: 'Publish', exact: true }).isDisabled());
    });

    await part('a console app: the fields, EnableSdkContainerSupport, image name and base image', async () => {
        await contextMenu(win, tree, 'Shop.Cli', ['Publish...']);
        panel = await findFrame(win, /Publish Shop\.Cli/, 40);
        check('Publish... opens the tab of Shop.Cli', !!panel);
        await pick(panel.locator('#new-target'), 'Container registry');
        check('the image name shows the default, shop-cli', await panel.locator('#container-repository').getAttribute('placeholder') === 'shop-cli');
        const finish = panel.getByRole('button', { name: 'Finish' });
        const problems = async () => (await panel.locator('.problem').allInnerTexts()).join(' | ');
        await panel.locator('#container-registry').fill('https://registry.example.com/team');
        check('a registry with https:// and a path is refused', await until(async () => /Enter the host of the registry/.test(await problems())) && await finish.isDisabled(), await problems());
        await panel.locator('#container-registry').fill('');
        await panel.locator('#container-repository').fill('Team/Shop Cli');
        check('an image name with capitals and a space is refused', await until(async () => /Lowercase letters, digits/.test(await problems())) && await finish.isDisabled(), await problems());
        await panel.locator('#container-repository').fill('team/shop-cli');
        await panel.locator('#container-tag').fill('');
        check('an empty tag is refused', await until(async () => /Enter a tag/.test(await problems())) && await finish.isDisabled(), await problems());
        await panel.locator('#container-tag').fill('-v1');
        check('a tag starting with - is refused', await until(async () => /A tag has letters, digits/.test(await problems())) && await finish.isDisabled(), await problems());
        await panel.locator('#container-tag').fill('v1');
        await panel.locator('#container-base-image').fill(`mcr.microsoft.com/dotnet/aspnet:${baseTag}`);
        await panel.locator('#container-archive').check();
        await pick(panel.locator('#container-runtime'), 'linux-x64');
        check('with valid values: no problem left, Finish on', await until(async () => !(await problems()) && await finish.isEnabled({ timeout: 1000 })), await problems());
        await finish.click();
        const file = join(cliDir, 'Properties/PublishProfiles/ContainerProfile.pubxml');
        check('the profile has the image name, the tag and the base image', await until(() => /<ContainerRepository>team\/shop-cli<\/ContainerRepository>/.test(xml(file))
            && /<PublishImageTag>v1<\/PublishImageTag>/.test(xml(file)) && xml(file).includes(`<ContainerBaseImage>mcr.microsoft.com/dotnet/aspnet:${baseTag}</ContainerBaseImage>`)), xml(file));
        const summaryOk = shown => shown['Image'] === 'team/shop-cli:v1' && shown['Base image'] === `mcr.microsoft.com/dotnet/aspnet:${baseTag}`
            && /bin[\\/]container[\\/]team[\\/]shop-cli\.tar\.gz$/.test(shown['Image file'] ?? '');
        check('the summary: image team/shop-cli:v1, the base image, the file bin/container/team/shop-cli.tar.gz (where the SDK writes it)',
            await until(async () => summaryOk(await summary())), JSON.stringify(await summary()));

        const before = readFileSync(cliFile, 'utf8');
        const publish = panel.getByRole('button', { name: 'Publish', exact: true });
        // Cancel: nothing changes, nothing runs
        await publish.click();
        let ask = await modal(win, 20);
        check('Publish asks to add EnableSdkContainerSupport (Shop.Cli is not a web project)', !!ask && /Shop\.Cli is not a web project/.test(ask.text) && ask.buttons.includes('Add and Publish'), ask?.text);
        await ask?.press('Cancel');
        await win.waitForTimeout(1500); // deliberate: after Cancel nothing may change or publish; a change would come within this
        check('Cancel: the project file is unchanged and nothing publishes', readFileSync(cliFile, 'utf8') === before && !/Publishing\.\.\./.test(await body()), (await body()).slice(0, 300));
        // A read-only project file (Linux/macOS file permissions)
        if (process.platform !== 'win32') {
            chmodSync(cliFile, 0o444);
            await publish.click();
            ask = await modal(win, 20);
            await ask?.press('Add and Publish');
            check('a read-only project file: "Could not add EnableSdkContainerSupport to Shop.Cli.csproj"', !!await waitForToast(win, /Could not add EnableSdkContainerSupport to Shop\.Cli\.csproj/, 15),
                JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
            check('and nothing publishes', readFileSync(cliFile, 'utf8') === before && !/Publishing\.\.\./.test(await body()), (await body()).slice(0, 300));
            chmodSync(cliFile, 0o644);
            await clearToasts(win);
        }
        await publish.click();
        ask = await modal(win, 20);
        await ask?.press('Add and Publish');
        check('Add and Publish writes EnableSdkContainerSupport into the project file', await until(() => /<EnableSdkContainerSupport>true<\/EnableSdkContainerSupport>/.test(readFileSync(cliFile, 'utf8'))), readFileSync(cliFile, 'utf8'));
        check('and publishes: "Saved ... team/shop-cli.tar.gz"', await until(async () => /Saved .*team[\\/]shop-cli\.tar\.gz\./.test(await body()) || /Publish failed/.test(await body()), 480)
            && /Saved/.test(await body()), (await body()).slice(0, 500));
        // The SDK puts an image name with a path into subfolders; a console app needs the PublishContainer target (it ignores WebPublishMethod)
        const archive = join(cliDir, 'bin/container/team/shop-cli.tar.gz');
        const names = existsSync(archive) ? tarNames(archive) : [];
        check('bin/container/team/shop-cli.tar.gz is an image archive', names.includes('manifest.json'), JSON.stringify(names.slice(0, 12)));
        const tarText = existsSync(archive) ? (() => { let data = readFileSync(archive); if (data[0] === 0x1f && data[1] === 0x8b) data = gunzipSync(data); return data.toString('latin1'); })() : '';
        check('tagged team/shop-cli:v1', tarText.includes('team/shop-cli:v1'), '');
        check('on the base image asked for (aspnet: its ASPNET_VERSION in the image config)', /ASPNET_VERSION=/.test(tarText), '');

        await panel.getByText('Open folder', { exact: true }).click();
        const opened = () => existsSync(join(ws.work, 'opened-urls.log')) ? readFileSync(join(ws.work, 'opened-urls.log'), 'utf8') : '';
        if (process.platform === 'linux') {
            check('Open folder opens bin/container/team', await until(() => /Shop\.Cli\/bin\/container\/team/.test(opened()), 10), opened());
        }
    });

    await part('a push the registry refuses: the tab names docker login', async () => {
        // Nothing listens on this port: the push fails after the image is built
        const closed = await freePort();
        await panel.getByRole('button', { name: 'Show all settings' }).click();
        await win.waitForTimeout(600);
        await panel.locator('#container-archive').uncheck();
        await panel.locator('#container-registry').fill(`localhost:${closed}`);
        await panel.getByRole('button', { name: 'Save' }).click();
        const file = join(cliDir, 'Properties/PublishProfiles/ContainerProfile.pubxml');
        check('Save writes the registry and drops the file', await until(() => xml(file).includes(`<RegistryUrl>localhost:${closed}</RegistryUrl>`) && !/ContainerArchiveOutputPath/.test(xml(file))), xml(file));
        // The tab shows the saved settings before Publish (clicked while it re-rendered, the result of the run before showed)
        check('the summary shows the registry', await until(async () => (await summary())['Registry'] === `localhost:${closed}`), JSON.stringify(await summary()));
        await win.waitForTimeout(1000);
        await panel.getByRole('button', { name: 'Publish', exact: true }).click();
        check(`Publish failed, and the tab says: docker login localhost:${closed} or podman login`, await until(async () => /Publish failed|Pushed /.test(await body()), 480)
            && (await body()).includes(`docker login localhost:${closed} or podman login localhost:${closed}`), `${(await body()).slice(0, 600)} | terminal: ${(await terminalText(win)).slice(-1500)}`);
        await panel.getByText('Copy image name').count().then(n => check('no Copy image name after a failure', n === 0));
    });

    await part('push to a local registry', async () => {
        if (!tool) {
            console.log('note: skipped, no docker or podman that runs Linux containers here (or CONTAINER_PUSH=0)');
            return;
        }
        execFileSync(tool, ['run', '-d', '--rm', '--name', registryName, '-p', `127.0.0.1:${port}:5000`, 'docker.io/library/registry:2'], { stdio: 'inherit', timeout: 180000 });
        registryStarted = true;
        await reopen();
        // Without the profiles of the parts before (PARTS=push), the tab starts with a new profile
        const newProfile = panel.getByRole('button', { name: 'New profile' });
        if (await newProfile.count()) await newProfile.click();
        await pick(panel.locator('#new-target'), 'Container registry');
        await panel.locator('#container-registry').fill(`localhost:${port}`);
        await panel.getByRole('button', { name: 'Finish' }).click();
        const file = join(profiles, `localhost_${port}.pubxml`);
        check(`Finish creates localhost_${port}.pubxml with the RegistryUrl`, await until(() => xml(file).includes(`<RegistryUrl>localhost:${port}</RegistryUrl>`)), xml(file));
        await panel.getByRole('button', { name: 'Publish', exact: true }).click();
        check(`Publish ends with "Pushed localhost:${port}/shop-web:latest."`, await until(async () => /Pushed |Publish failed/.test(await body()), 480)
            && (await body()).includes(`Pushed localhost:${port}/shop-web:latest.`), (await body()).slice(0, 500));
        const tags = await fetch(`http://127.0.0.1:${port}/v2/shop-web/tags/list`).then(r => r.json()).catch(e => ({ error: String(e) }));
        check('the registry lists shop-web:latest', tags.tags?.includes('latest'), JSON.stringify(tags));
        await panel.getByText('Copy image name', { exact: true }).click();
        const copied = await until(async () => await app.evaluate(({ clipboard }) => clipboard.readText()) === `localhost:${port}/shop-web:latest`, 5);
        check(`Copy image name puts localhost:${port}/shop-web:latest on the clipboard`, copied, await app.evaluate(({ clipboard }) => clipboard.readText()));
    });

    await part('load into the local Docker or Podman (no registry)', async () => {
        if (!tool) {
            console.log('note: skipped, no docker or podman that runs Linux containers here (or CONTAINER_PUSH=0)');
            return;
        }
        await reopen();
        const newProfile = panel.getByRole('button', { name: 'New profile' });
        if (await newProfile.count()) await newProfile.click();
        await pick(panel.locator('#new-target'), 'Container registry');
        await panel.locator('#container-repository').fill(localImage);
        await panel.getByRole('button', { name: 'Finish' }).click();
        check('the summary says Local Docker or Podman', await until(async () => (await summary())['Target'] === 'Local Docker or Podman'), JSON.stringify(await summary()));
        await panel.getByRole('button', { name: 'Publish', exact: true }).click();
        check(`Publish ends with "Loaded ${localImage}:latest into the local Docker or Podman."`, await until(async () => /Loaded |Publish failed/.test(await body()), 480)
            && (await body()).includes(`Loaded ${localImage}:latest into the local Docker or Podman.`), (await body()).slice(0, 500));
        imageLoaded = true;
        let inspected = '';
        try { inspected = execFileSync(tool, ['image', 'inspect', `${localImage}:latest`, '--format', '{{.Id}}'], { encoding: 'utf8', timeout: 30000 }).trim(); } catch (e) { inspected = String(e); }
        check(`${tool} has the image ${localImage}:latest`, /^sha256:/.test(inspected), inspected);
    });
} finally {
    await app.close();
    if (imageLoaded) {
        try { execFileSync(tool, ['rmi', '-f', `${localImage}:latest`], { stdio: 'ignore', timeout: 60000 }); } catch (e) { console.log(`note: could not remove ${localImage}: ${e}`); }
    }
    if (registryStarted) {
        try { execFileSync(tool, ['rm', '-f', registryName], { stdio: 'ignore', timeout: 60000 }); } catch (e) { console.log(`note: could not remove ${registryName}: ${e}`); }
    }
}
