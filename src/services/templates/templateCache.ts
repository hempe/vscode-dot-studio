import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { TemplateInfo, TemplateOption } from '../../types/templateWizard';

export type { TemplateInfo, TemplateOption };

/** Parameters every template has, which the wizard sets itself */
const BUILT_IN_PARAMETERS = new Set(['name', 'language', 'type']);

function optionType(dataType: string | null | undefined): TemplateOption['type'] {
    switch ((dataType ?? '').toLowerCase()) {
        case 'bool':
        case 'boolean': return 'bool';
        case 'choice': return 'choice';
        case 'int':
        case 'integer':
        case 'float':
        case 'hex': return 'number';
        default: return 'text';
    }
}

/**
 * The templates in the template engine's cache (`templatecache.json`): for each template and language the version
 * `dotnet new` uses (highest precedence), with its parameters as options under their CLI names.
 */
export function parseTemplateCache(json: string): TemplateInfo[] {
    const cache = JSON.parse(json.replace(/^﻿/, ''));
    const groups = new Map<string, any[]>();
    for (const template of cache.TemplateInfo ?? []) {
        const key = `${template.GroupIdentity ?? template.Identity}|${template.TagsCollection?.language ?? ''}`;
        groups.set(key, [...(groups.get(key) ?? []), template]);
    }

    return [...groups.values()].map((versions): TemplateInfo => {
        const [template, ...older] = [...versions].sort((a, b) => b.Precedence - a.Precedence);
        // `dotnet new` treats the versions as one template: `--framework net8.0` picks the 8.0 one
        const olderChoices = (symbol: string) => older.flatMap(version =>
            Object.entries((version.Parameters ?? []).find((parameter: any) => parameter.Name === symbol)?.Choices ?? {}));
        let symbols: Record<string, { longName?: string; isHidden?: boolean | string }> = {};
        try {
            symbols = template.HostData ? JSON.parse(template.HostData).symbolInfo ?? {} : {};
        } catch {
            // Malformed host data: CLI names default to the parameter names
        }
        const options = (template.Parameters ?? [])
            .filter((parameter: any) => parameter.Type === 'parameter' && !parameter.IsName && !BUILT_IN_PARAMETERS.has(parameter.Name))
            .filter((parameter: any) => String(symbols[parameter.Name]?.isHidden).toLowerCase() !== 'true')
            .map((parameter: any): TemplateOption => ({
                name: symbols[parameter.Name]?.longName || parameter.Name,
                symbol: parameter.Name,
                type: optionType(parameter.DataType),
                label: parameter.Description || parameter.Documentation || parameter.DisplayName || parameter.Name,
                ...(parameter.DefaultValue !== null && parameter.DefaultValue !== undefined ? { defaultValue: String(parameter.DefaultValue) } : {}),
                ...(parameter.Choices ? {
                    choices: [...Object.entries(parameter.Choices), ...olderChoices(parameter.Name)]
                        .filter(([value], index, all) => all.findIndex(([other]) => other === value) === index)
                        .map(([value, choice]: [string, any]) => ({ value, description: choice?.DisplayName || choice?.Description || '' })),
                } : {}),
            }));

        return {
            identity: template.Identity,
            name: template.Name,
            shortName: template.ShortNameList?.[0] ?? template.Identity,
            description: template.Description ?? '',
            language: template.TagsCollection?.language || undefined,
            // The solution templates carry no type tag: without checking the classification they were projects,
            // and creating one as a project added a second solution and then undid everything
            type: template.TagsCollection?.type
                ?? (template.Classifications?.includes('Solution') ? 'solution' : 'project'),
            tags: template.Classifications ?? [],
            defaultName: template.DefaultName || undefined,
            options,
        };
    });
}

/** `--option value` for every option whose value differs from its default */
export function optionArgs(options: TemplateOption[], values: Record<string, string | boolean>): string[] {
    return options.flatMap(option => {
        if (!(option.name in values)) {
            return [];
        }
        const value = String(values[option.name]);
        const defaultValue = option.type === 'bool' ? (option.defaultValue ?? 'false').toLowerCase() : option.defaultValue ?? '';
        return value === defaultValue || (option.type !== 'bool' && value === '') ? [] : [`--${option.name}`, value];
    });
}

/**
 * The .NET CLI's culture for VS Code's language (`zh-cn` is `zh-Hans` there); English for what it has no translations of. The
 * template cache is written in the language of the `dotnet new list` that wrote it: without this it was the system's (#231 of
 * vscode-solution-explorer: "Klassenbibliothek" in an English VS Code on a German system).
 */
export function cliLanguage(vscodeLanguage: string): string {
    const language = vscodeLanguage.toLowerCase();
    const known: Record<string, string> = {
        'zh-cn': 'zh-Hans', 'zh-tw': 'zh-Hant', 'pt-br': 'pt-BR',
        cs: 'cs', de: 'de', en: 'en', es: 'es', fr: 'fr', it: 'it', ja: 'ja', ko: 'ko', pl: 'pl', ru: 'ru', tr: 'tr',
    };
    return known[language] ?? known[language.split('-')[0]] ?? 'en';
}

/**
 * The environment for a `dotnet` run in VS Code's language. Every `dotnet new` of the extension uses it: the template engine
 * rewrites its whole cache when `dotnet new` runs in another UI language than the last one did ("en" for the list, "en-US"
 * for the wizard's runs before), which is slow, and a read meanwhile found a cut-off file.
 */
export function cliLanguageEnv(language: string | undefined): NodeJS.ProcessEnv {
    return language ? { ...process.env, DOTNET_CLI_UI_LANGUAGE: cliLanguage(language) } : process.env;
}

function run(args: string[], cwd: string | undefined, language?: string): Promise<string> {
    return new Promise(resolve => execFile('dotnet', args, { timeout: 60000, cwd, env: cliLanguageEnv(language) }, (_error, stdout) => resolve(stdout ?? '')));
}

const CACHE_READ_TRIES = 3;
const CACHE_READ_DELAY_MS = 150;

/**
 * The templates in the cache file. Another `dotnet new` (the wizard's, a terminal's, another window's) may be rewriting it:
 * a cut-off or empty file is read again a few times; only one that stays broken gives no templates.
 */
async function readCacheFile(cacheFile: string): Promise<TemplateInfo[]> {
    for (let attempt = 1; ; attempt++) {
        try {
            return parseTemplateCache(await fs.promises.readFile(cacheFile, 'utf8'));
        } catch {
            if (attempt >= CACHE_READ_TRIES) {
                return [];
            }
            await new Promise(resolve => setTimeout(resolve, CACHE_READ_DELAY_MS));
        }
    }
}

const templatesByFolder = new Map<string, Promise<TemplateInfo[]>>();

/** Forgets the templates read so far: the next readTemplates lists them again (after `dotnet new install`) */
export function forgetTemplates(): void {
    templatesByFolder.clear();
}

/**
 * All installed templates, as the SDK that `dotnet new` runs in `cwd` (the solution's folder, where `global.json` may
 * pick an older SDK than the newest one) knows them. `dotnet new list` brings the cache of that SDK up to date, then
 * the cache is read; once per session and folder.
 */
export function readTemplates(cwd?: string, language?: string): Promise<TemplateInfo[]> {
    const key = `${cwd ?? ''}|${language ?? ''}`;
    let templates = templatesByFolder.get(key);
    if (!templates) {
        templates = (async () => {
            const version = (await run(['--version'], cwd, language)).trim();
            await run(['new', 'list'], cwd, language);
            // Where the .NET CLI keeps it: under DOTNET_CLI_HOME when that is set (the dotnet-new tests give each file its own, #29)
            const cliHome = process.env.DOTNET_CLI_HOME || os.homedir();
            const cacheFile = path.join(cliHome, '.templateengine', 'dotnetcli', version, 'templatecache.json');
            const found = await readCacheFile(cacheFile);
            // No templates means the cache could not be read (an SDK always has some): the next wizard reads it again
            if (found.length === 0) {
                templatesByFolder.delete(key);
            }
            return found;
        })();
        templatesByFolder.set(key, templates);
    }
    return templates;
}
