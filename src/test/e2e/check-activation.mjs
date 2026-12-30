// Roadmap 1.5 item 11 (code loaded per feature): the extension activates only where .NET is. A folder without .NET and an empty window
// leave it unloaded (Developer: Show Running Extensions does not list it), and .NET: Create New Project... there still works (VS Code
// activates it for its command; the wizard's code loads from out/chunks). A solution, solution filter or project file opened without a
// folder (`code App.slnx`) activates it through the file's language and the window reopens on the file's folder.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, prepareWorkspace, runCommand, check, part, screenshotFailure, tempRoot, closeActiveEditor, waitForToast, toasts, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const until = async (fn, seconds) => {
    for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
        if (await fn().catch(() => false)) return true;
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    return false;
};

/** Whether Running Extensions lists this extension (it lists the activated ones) */
async function isActivated(win) {
    await runCommand(win, 'Developer: Show Running Extensions');
    const list = win.locator('.monaco-list[aria-label="Runtime Extensions"]');
    await list.waitFor({ timeout: 15000 });
    await win.waitForTimeout(1000);
    const active = await list.locator('.monaco-list-row[aria-label="dotnet-studio"]').count() > 0;
    await closeActiveEditor(win);
    return active;
}

await part('a folder without .NET', async () => {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, 'web');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'package.json'), '{ "name": "web" }\n');
    const { app, win } = await launch({ work, folder });
    try {
        await win.waitForTimeout(8000); // deliberate: the extension must NOT start in a folder without .NET; nothing to wait for
        check('the extension is not loaded', !await isActivated(win));
        await runCommand(win, '.NET: Create New Project...');
        const wizard = await until(async () => {
            for (const frame of win.frames().filter(f => f.url().includes('fake.html'))) {
                if (await frame.getByPlaceholder('Search templates').count() > 0) return true;
            }
            return false;
        }, 90);
        check('.NET: Create New Project... opens the wizard (its code from a chunk)', wizard);
        check('the extension is loaded now', await isActivated(win));
        // The Error List's view is hidden in a folder without .NET: Show Error List says why instead of doing nothing
        await runCommand(win, '.NET: Show Error List');
        const toast = await waitForToast(win, /this folder has no solution or project file/, 20);
        check('Show Error List says the folder has no solution or project', !!toast);
        check('and offers Open Folder...', !!toast && await toast.getByRole('button', { name: 'Open Folder...' }).count() === 1);
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

/** The activations of extensions in the window's extension host log (`ExtensionService#_doActivateExtension <id>, ... root cause: <id>`) */
function activations(work) {
    const lines = [];
    const walk = dir => {
        for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name === 'exthost.log') lines.push(...readFileSync(full, 'utf8').split('\n').filter(line => line.includes('_doActivateExtension')));
        }
    };
    walk(join(work, 'profile', 'logs'));
    return lines;
}
/** The extension's own log (Output > Shinobi .NET Studio) */
function ownLog(work) {
    let text = '';
    const walk = dir => {
        for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith('Shinobi .NET Studio.log')) text += readFileSync(full, 'utf8');
        }
    };
    walk(join(work, 'profile', 'logs'));
    return text;
}
const csharpActivations = work => activations(work).filter(line => /_doActivateExtension (ms-dotnettools|muhammad-sammy)\.csharp\b/.test(line));
const NEEDS_CSHARP = /A C# extension is needed/;
const csproj = `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`;

/** A frontend folder: package.json, an XML file and a .http file (both languages activate this extension) */
function frontendFolder() {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, 'web');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'package.json'), '{ "name": "web" }\n');
    writeFileSync(join(folder, 'config.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<config><item key="a" /></config>\n');
    writeFileSync(join(folder, 'api.http'), '@host = http://localhost:5000\n\nGET {{host}}/api/items\n');
    return { work, folder };
}

// #144: an .xml or .http file activates this extension in any folder; in one without .NET it must not start the C# extension (its
// language server, and C# Dev Kit's) nor say that a C# extension is needed. A project file created later starts both as before.
await part('a frontend folder with .xml and .http files and a C# extension', async () => {
    const { work, folder } = frontendFolder();
    const { app, win } = await launch({ work, folder }, { csharp: 'open-vsx', args: [join(folder, 'config.xml'), join(folder, 'api.http')] });
    try {
        check('the .xml or .http file activates the extension', await until(() => isActivated(win), 60));
        await win.waitForTimeout(8000); // deliberate: the C# extension must NOT start; nothing to wait for
        check('the C# extension is not started', csharpActivations(work).length === 0, csharpActivations(work).join(' | '));
        writeFileSync(join(folder, 'Web.csproj'), csproj);
        check('a project file created in the folder starts the C# extension', await until(async () => csharpActivations(work).some(line => /root cause: shinobi\.dotnet/.test(line)), 60),
            activations(work).join(' | '));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

await part('a frontend folder with .xml and .http files and no C# extension', async () => {
    const { work, folder } = frontendFolder();
    const { app, win } = await launch({ work, folder }, { args: [join(folder, 'config.xml'), join(folder, 'api.http')] });
    try {
        check('the .xml or .http file activates the extension', await until(() => isActivated(win), 60));
        await win.waitForTimeout(8000); // deliberate: the notification must NOT show; nothing to wait for
        const shown = await toasts(win);
        if (shown.length) console.log(`NOTE  notifications: ${shown.join(' | ')}`);
        check('no "A C# extension is needed" notification', !shown.some(text => NEEDS_CSHARP.test(text)), shown.join(' | '));
        // a toast can hide by itself: the extension's log says whether the check ran
        check('the check for a C# extension did not run', !ownLog(work).includes('No C# extension installed'));
        writeFileSync(join(folder, 'Web.csproj'), csproj);
        check('a project file created in the folder brings it', !!await waitForToast(win, NEEDS_CSHARP, 60));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

// The activation globs are case-sensitive on Linux: a folder whose only .NET file is App.SLN (made on Windows, which ignores case) starts it too
await part('a folder with only App.SLN', async () => {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, 'upper');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'App.SLN'), '\r\nMicrosoft Visual Studio Solution File, Format Version 12.00\r\n# Visual Studio Version 17\r\nGlobal\r\nEndGlobal\r\n');
    const { app, win } = await launch({ work, folder });
    try {
        check('the extension starts by itself', await until(() => isActivated(win), 60));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

await part('an empty window', async () => {
    const { app, win } = await launch({ work: mkdtempSync(join(tempRoot, 'shinobi-pw-')), folder: null });
    try {
        await win.waitForTimeout(8000); // deliberate: the extension must NOT start in an empty window; nothing to wait for
        check('the extension is not loaded', !await isActivated(win));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

// The file opened in an empty window; the window reopens on the folder named
const opened = [
    ['a .slnx', ws => join(ws.folder, 'Contoso.slnx'), 'Contoso'],
    ['a .sln', ws => {
        const file = join(ws.folder, 'Plain.sln');
        writeFileSync(file, '\r\nMicrosoft Visual Studio Solution File, Format Version 12.00\r\n# Visual Studio Version 17\r\nGlobal\r\nEndGlobal\r\n');
        return file;
    }, 'Contoso'],
    ['a .slnf', ws => {
        const file = join(ws.folder, 'Core.slnf');
        writeFileSync(file, JSON.stringify({ solution: { path: 'Contoso.slnx', projects: ['src\\Shop.Core\\Shop.Core.csproj'] } }, null, 2));
        return file;
    }, 'Contoso'],
    ['a .csproj', ws => join(ws.folder, 'src/Shop.Core/Shop.Core.csproj'), 'Shop.Core'],
];
for (const [name, fileOf, folderName] of opened) {
    await part(`${name} opened without a folder`, async () => {
        const ws = prepareWorkspace();
        const file = fileOf(ws);
        const { app, win } = await launch({ work: ws.work, folder: null }, { args: [file] });
        try {
            // the title names the folder once one is open ("Contoso.slnx - Code - OSS" before, "Contoso - Code - OSS" after; "[Extension Development Host] " in front)
            const moved = await until(async () => (await Promise.all(app.windows().map(w => w.title()))).some(title => title.replace(/^\[[^\]]*\]\s*/, '').split(' - ').map(segment => segment.trim()).includes(folderName)), 60);
            const titles = await Promise.all(app.windows().map(w => w.title().catch(() => '')));
            check(`${name}: the window reopens on ${folderName}`, moved, titles.join(' | '));
        } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
    });
}
