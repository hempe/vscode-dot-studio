// docs/publish.md, "Container registry" (the sample's Shop.Web): New profile > Target > Container registry with "Save as a .tar.gz file instead"
// creates ContainerProfile.pubxml in Visual Studio's shape; Publish builds the image with the .NET SDK into bin/container/shop-web.tar.gz (an image
// archive with a manifest.json; no Docker needed, only access to mcr.microsoft.com for the base image); the tab opens again with the same settings.
// A Dockerfile profile (Visual Studio's Docker build) is refused with its own text. Push to a local registry: only where docker or podman can run
// a Linux container (registry:2 on a free port, removed at the end); skipped with a note otherwise (Windows runners, machines without either), or
// with CONTAINER_PUSH=0.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, contextMenu, findFrame, part, settle, check } from './lib.mjs';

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
// The registry speaks plain HTTP: the SDK accepts that on localhost without DOTNET_CONTAINER_INSECURE_REGISTRIES (checked with SDK 10.0.114)

const ws = prepareWorkspace({});
const projectDir = join(ws.folder, 'src/Shop.Web');
const profiles = join(projectDir, 'Properties/PublishProfiles');
const { app, win } = await launch(ws);
let registryStarted = false;
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 20) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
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
    const pick = async (locator, option) => { await locator.click(); await panel.getByRole('option', { name: option, exact: true }).click(); await win.waitForTimeout(400); };
    const summary = async () => Object.fromEntries(await panel.locator('.summary dt').evaluateAll(dts => dts.map(dt => [dt.textContent, dt.nextElementSibling?.textContent])));
    const xml = file => existsSync(file) ? readFileSync(file, 'utf8') : '';

    await part('a container image saved as .tar.gz', async () => {
        check('Publish... opens the tab', !!await open());
        await pick(panel.locator('#new-target'), 'Container registry');
        check('Target > Container registry shows the container settings', /Publish to a container registry/.test(await body()), (await body()).slice(0, 300));
        check('the image name shows the default, shop-web', await panel.locator('#container-repository').getAttribute('placeholder') === 'shop-web');
        // A registry typed before the file option is turned on: greyed out, not saved, not in the image name
        await panel.locator('#container-registry').fill('localhost:5000');
        await panel.locator('#container-archive').check();
        check('the file option starts with bin/container/ and turns the registry off',
            await panel.locator('#container-archive-path').inputValue() === 'bin/container/' && await panel.locator('#container-registry').isDisabled());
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
        await win.waitForTimeout(600);
        check('Show all settings has the file option on', await panel.locator('#container-archive').isChecked() && await panel.locator('#container-archive-path').inputValue() === 'bin/container/');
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
    });
} finally {
    await app.close();
    if (registryStarted) {
        try { execFileSync(tool, ['rm', '-f', registryName], { stdio: 'ignore', timeout: 60000 }); } catch (e) { console.log(`note: could not remove ${registryName}: ${e}`); }
    }
}
