// docs/configuration-manager.md, "The .NET SDK (global.json)" (#176), in the real VS Code on a copy of the sample (no global.json above it):
// - .NET: Select .NET SDK... lists the installed SDKs newest first (as `dotnet --list-sdks` has them), the one in use marked, and says no
//   global.json pins one
// - picking one and latestPatch writes global.json next to the solution with sdk.version and rollForward; the message names the file with
//   Reload Window; `dotnet --version` in the folder is then of that major and minor version
// - opened again: the pinned one is marked, the top line says what global.json pins, the roll-forward list starts on the current policy;
//   No pin removes a global.json that held only the pin
// - a global.json with other settings (test.runner) keeps them when the SDK is pinned (rollForward disable)
// Works with one SDK installed too (then it pins that one).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, settle, runCommand, quickItems, quickInput, pickQuick, waitForToast, clearToasts, sh, check, part, waitForJsonFile } from './lib.mjs';

const ws = prepareWorkspace({});
const globalJson = join(ws.folder, 'global.json');
// What dotnet itself says, newest first (the list sorts as dotnet orders versions: numbers, a preview before its release)
const installed = (await sh(ws, 'dotnet --list-sdks')).split(/\r?\n/).map(line => /^(\S+)\s+\[/.exec(line)?.[1]).filter(Boolean).reverse();
check('(dotnet lists at least one SDK)', installed.length > 0, JSON.stringify(installed));
const inUse = (await sh(ws, 'dotnet --version')).trim();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 4; i++) { if (await fn()) return true; await sleep(250); } return false; };

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    const placeholder = async () => (await quickInput(win))?.locator('.quick-input-box input').getAttribute('placeholder').catch(() => '') ?? '';
    const versions = async () => (await quickItems(win)).map(item => item.split(' ')[0]);
    const open = async () => {
        await runCommand(win, '.NET: Select .NET SDK...');
        await until(async () => (await versions()).includes(installed[0]), 30);
    };
    // The second newest (an older SDK than the one in use), or the only one
    const picked = installed[1] ?? installed[0];

    await part('pin an SDK', async () => {
        // (clearToasts presses Escape, which would close a quick pick: before the command)
        await clearToasts(win);
        await open();
        // The list draws only the rows in view (the Windows runner has 14 SDKs, run 51750909277): those are the newest, in dotnet's order
        const shown = await versions();
        check('the installed SDKs, newest first', shown.length >= Math.min(installed.length, 5) && JSON.stringify(shown) === JSON.stringify(installed.slice(0, shown.length)),
            JSON.stringify(await quickItems(win)));
        check(`${inUse} is marked "in use"`, (await quickItems(win)).some(item => item.startsWith(`${inUse} in use`)), JSON.stringify(await quickItems(win)));
        check('the top line says no global.json pins one', (await placeholder()) === `No global.json pins an SDK; ${inUse} is in use, the newest installed`, await placeholder());
        check('no "No pin" while nothing is pinned', !(await quickItems(win)).some(item => item.startsWith('No pin')), JSON.stringify(await quickItems(win)));
        await pickQuick(win, new RegExp(`^${picked.replace(/\./g, '\\.')}\\b`));
        await until(async () => (await versions())[0] === 'latestFeature', 15);
        check('the roll-forward policies, latestFeature first', JSON.stringify(await versions()) === JSON.stringify(['latestFeature', 'latestPatch', 'patch', 'latestMinor', 'latestMajor', 'disable']), JSON.stringify(await quickItems(win)));
        await pickQuick(win, /^latestPatch\b/);
        // Windows writes a file empty first: wait until it parses with the pin
        const written = await waitForJsonFile(globalJson, json => json?.sdk?.version === picked && json.sdk.rollForward === 'latestPatch');
        check(`global.json next to the solution: { "sdk": { "version": "${picked}", "rollForward": "latestPatch" } }`, written.ok, written.text || 'no file');
        const toast = await waitForToast(win, /pins the \.NET SDK/, 15);
        const text = toast ? (await toast.innerText()).replace(/\s+/g, ' ') : '';
        check(`the message: global.json pins the .NET SDK ${picked} (rollForward: latestPatch), with Reload Window`,
            text.includes(`global.json pins the .NET SDK ${picked} (rollForward: latestPatch). Reload the window so that the C# extension uses it too.`) && text.includes('Reload Window'), text || 'no message');
        await clearToasts(win);
        const now = (await sh(ws, 'dotnet --version')).trim();
        const majorMinor = version => version.split('.').slice(0, 2).join('.');
        check(`dotnet in the folder now uses ${majorMinor(picked)}`, majorMinor(now) === majorMinor(picked), now);
    });

    await part('opened again: the pin shown, No pin removes the file', async () => {
        await open();
        const now = (await sh(ws, 'dotnet --version')).trim();
        check('the top line says what global.json pins', (await placeholder()) === `global.json pins ${picked} (rollForward: latestPatch); ${now} is in use`, await placeholder());
        check(`${picked} is marked pinned`, (await quickItems(win)).some(item => item.startsWith(`${picked} pinned in global.json`)), JSON.stringify(await quickItems(win)));
        await pickQuick(win, new RegExp(`^${picked.replace(/\./g, '\\.')}\\b`));
        await until(async () => (await versions())[0] === 'latestFeature', 15);
        const active = await win.locator('.quick-input-list .monaco-list-row.focused .label-name').first().textContent({ timeout: 2000 }).catch(() => '');
        check('the roll-forward list starts on the current policy, latestPatch', active?.trim() === 'latestPatch', active);
        await win.keyboard.press('Escape');
        check('Escape changes nothing', JSON.parse(readFileSync(globalJson, 'utf8')).sdk.rollForward === 'latestPatch', readFileSync(globalJson, 'utf8'));
        await clearToasts(win);
        await open();
        // No pin is the last row, below the view with many SDKs installed: typed into the filter it is in view
        await (await quickInput(win)).locator('.quick-input-box input').fill('No pin');
        await pickQuick(win, /^No pin\b/);
        check('No pin removes global.json (it held only the pin)', await until(() => !existsSync(globalJson), 15));
        const toast = await waitForToast(win, /was removed/, 15);
        check('and says so', !!toast && /global\.json was removed: it held only the SDK pin\. dotnet now uses the newest SDK\./.test((await toast.innerText()).replace(/\s+/g, ' ')),
            toast ? await toast.innerText() : 'no message');
        await clearToasts(win);
    });

    await part('a global.json with other settings keeps them', async () => {
        writeFileSync(globalJson, '{\n  "test": {\n    "runner": "Microsoft.Testing.Platform"\n  }\n}\n');
        await open();
        await pickQuick(win, new RegExp(`^${installed[0].replace(/\./g, '\\.')}\\b`));
        await until(async () => (await versions())[0] === 'latestFeature', 15);
        await pickQuick(win, /^disable\b/);
        const written = await waitForJsonFile(globalJson, json => json?.sdk?.version === installed[0]);
        check('the pin is added with rollForward disable, test.runner stays', written.ok && written.json.sdk.rollForward === 'disable' && written.json.test?.runner === 'Microsoft.Testing.Platform', written.text);
        await clearToasts(win);
    });
} finally {
    await app.close();
}
