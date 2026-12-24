// VS Code and the extension in another display language (scripts/languages.js): the language pack in the test profile, the texts of
// l10n/bundle.l10n.<code>.json and package.nls.<code>.json.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { repo } from './env.mjs';
import { installExtension, launch, linkCSharp, template } from './launch.mjs';

/** A language of scripts/languages.js ({ code, name, languagePack }) by VS Code's code (`de`, `zh-cn`) */
export function uiLanguage(code) {
    return createRequire(import.meta.url)(join(repo, 'scripts/languages.js')).language(code);
}

/** The translations of a language: `text(key, ...args)` a text of the extension host or a webview by its English key in
 *  l10n/bundle.l10n.<code>.json with {0}... filled in, `nls(key)` a manifest text by its key in package.nls.<code>.json. Both throw when the
 *  file has no text for the key, or the English one, so a check never compares English with English; a text that is the same in both
 *  languages (German's "Updates", "Code") passes only when its key is named in `same` */
export function translations(code, { same = [] } = {}) {
    const json = file => JSON.parse(readFileSync(join(repo, file), 'utf8'));
    const bundle = json(`l10n/bundle.l10n.${code}.json`);
    const nlsEn = json('package.nls.json');
    const nlsLang = json(`package.nls.${code}.json`);
    const kept = new Set(same);
    return {
        text(key, ...args) {
            if (!bundle[key] || (bundle[key] === key && !kept.has(key))) throw new Error(`bundle.l10n.${code}.json has no translation for "${key}"`);
            return bundle[key].replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)]));
        },
        nls(key) {
            if (!nlsLang[key] || (nlsLang[key] === nlsEn[key] && !kept.has(key))) throw new Error(`package.nls.${code}.json has no translation for ${key}`);
            return nlsLang[key];
        },
    };
}

/** A text of the extension host or a webview in Chinese, by its English key in l10n/bundle.l10n.zh-cn.json, with {0}... filled in
 *  (throws when the bundle has no Chinese text for it, so a check never compares English with English) */
export function zh(key, ...args) {
    return translations('zh-cn').text(key, ...args);
}

/** Makes the test profile start VS Code in a language of scripts/languages.js (`code`: `de`, `zh-cn`): installs its language pack
 *  (MS-CEINTL.vscode-language-pack-...) into the run's extensions folder (never the user's) with the CLI of the VS Code under test
 *  (Open VSX for Code - OSS, the Marketplace for CODE_EXECUTABLE) and starts VS Code once, which writes languagepacks.json into the
 *  profile (the CLI that installs the pack does not; without it `--locale=<code>` stays English). Returns the arguments for launch():
 *  `launch(ws, { args: await displayLanguage(ws, 'de') })`.
 *  `options` are launch()'s of the later starts: with { csharp } the C# extension is linked before the pack is installed, since VS Code
 *  registers the folder's extensions in its extensions.json then and drops a link made later (the Solution Explorer then said the C#
 *  extension was missing) */
export async function displayLanguage(ws, code, options = {}) {
    const { languagePack } = uiLanguage(code);
    if (options.csharp) linkCSharp(ws, options.csharp);
    await installExtension(ws, languagePack);
    // the profile template that launch copies must not bring one that names the language pack of an earlier run's folder
    const languagePacks = join(ws.work, 'profile', 'languagepacks.json');
    const templatePacks = join(template, 'languagepacks.json');
    rmSync(templatePacks, { force: true });
    const first = await launch(ws, { csharp: options.csharp ?? false, args: [`--locale=${code}`] });
    for (let i = 0; i < 120 && !existsSync(languagePacks); i++) await first.win.waitForTimeout(250);
    await first.app.close();
    rmSync(templatePacks, { force: true });
    if (!existsSync(languagePacks) || !readFileSync(languagePacks, 'utf8').includes(`"${code}"`)) {
        throw new Error(`the language pack is not registered in the profile (no ${code} in languagepacks.json)`);
    }
    return [`--locale=${code}`];
}

/** displayLanguage(ws, 'zh-cn', options): VS Code in Chinese */
export async function chinese(ws, options = {}) {
    return displayLanguage(ws, 'zh-cn', options);
}
