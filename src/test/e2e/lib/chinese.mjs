// VS Code and the extension in Chinese: the language pack in the test profile, the Chinese texts of l10n/bundle.l10n.zh-cn.json.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { repo } from './env.mjs';
import { installExtension, launch, linkCSharp, template } from './launch.mjs';

/** A text of the extension host or a webview in Chinese, by its English key in l10n/bundle.l10n.zh-cn.json, with {0}... filled in
 *  (throws when the bundle has no Chinese text for it, so a check never compares English with English) */
export function zh(key, ...args) {
    const bundle = JSON.parse(readFileSync(join(repo, 'l10n/bundle.l10n.zh-cn.json'), 'utf8'));
    if (!bundle[key] || bundle[key] === key) throw new Error(`bundle.l10n.zh-cn.json has no Chinese text for "${key}"`);
    return bundle[key].replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)]));
}

/** Makes the test profile start VS Code in Chinese: installs the language pack MS-CEINTL.vscode-language-pack-zh-hans into the run's
 *  extensions folder (never the user's) and starts VS Code once, which writes languagepacks.json into the profile (the CLI that installs
 *  the pack does not; without it `--locale=zh-cn` stays English). Returns the arguments for launch(): `launch(ws, { args: await chinese(ws) })`.
 *  `options` are launch()'s of the later starts: with { csharp } the C# extension is linked before the pack is installed, since VS Code
 *  registers the folder's extensions in its extensions.json then and drops a link made later (the Solution Explorer then said the C#
 *  extension was missing) */
export async function chinese(ws, options = {}) {
    if (options.csharp) linkCSharp(ws, options.csharp);
    await installExtension(ws, 'MS-CEINTL.vscode-language-pack-zh-hans');
    // the profile template that launch copies must not bring one that names the language pack of an earlier run's folder
    const languagePacks = join(ws.work, 'profile', 'languagepacks.json');
    const templatePacks = join(template, 'languagepacks.json');
    rmSync(templatePacks, { force: true });
    const first = await launch(ws, { csharp: options.csharp ?? false, args: ['--locale=zh-cn'] });
    for (let i = 0; i < 120 && !existsSync(languagePacks); i++) await first.win.waitForTimeout(250);
    await first.app.close();
    rmSync(templatePacks, { force: true });
    if (!existsSync(languagePacks) || !readFileSync(languagePacks, 'utf8').includes('"zh-cn"')) throw new Error('the language pack is not registered in the profile (no zh-cn in languagepacks.json)');
    return ['--locale=zh-cn'];
}
