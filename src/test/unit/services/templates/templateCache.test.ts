import { describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { cliLanguage, cliLanguageEnv, optionArgs, parseTemplateCache, TemplateInfo } from '../../../../services/templates/templateCache';

const templates = parseTemplateCache(fs.readFileSync(path.join(__dirname, '../../../../__fixtures__/dotnet-new/templatecache.json'), 'utf8'));
const find = (shortName: string, language = 'C#') => templates.find(t => t.shortName === shortName && (t.language ?? 'C#') === language)!;

describe('parseTemplateCache', () => {
    it('keeps the newest version of each template and language', () => {
        expect(templates.filter(t => t.shortName === 'webapi' && t.language === 'C#')).toHaveLength(1);
        expect(find('webapi').identity).toBe('Microsoft.Web.WebApi.CSharp.10.0');
        expect(templates.filter(t => t.shortName === 'classlib').map(t => t.language).sort()).toEqual(['C#', 'F#', 'VB']);
    });

    it('offers the frameworks of all versions, as dotnet new does', () => {
        const framework = find('webapi').options.find(o => o.name === 'framework')!;
        expect(framework.defaultValue).toBe('net10.0');
        expect(framework.choices!.map(c => c.value)[0]).toBe('net10.0');
        expect(framework.choices!.length).toBeGreaterThan(1);
        expect(new Set(framework.choices!.map(c => c.value)).size).toBe(framework.choices!.length);
    });

    it('reads name, description, type, tags and default name', () => {
        expect(find('webapi')).toMatchObject({
            name: 'ASP.NET Core Web API',
            type: 'project',
            tags: ['Web', 'Web API', 'API', 'Service'],
            defaultName: 'WebApplication',
        });
        expect(find('webapi').description).toMatch(/^A project template for creating a RESTful Web API/);
        expect(find('apicontroller')).toMatchObject({ type: 'item', defaultName: 'ValueController' });
        expect(templates.find(t => t.shortName === 'editorconfig')).toMatchObject({ type: 'item', language: undefined });
    });

    it('marks the solution templates, which have no type tag, as solutions', () => {
        // `dotnet new sln`: the cache has no type/language of it, only the Solution classification
        const [solution] = parseTemplateCache(JSON.stringify({
            TemplateInfo: [{
                Identity: 'Microsoft.Standard.QuickStarts.Solution', Name: 'Solution File',
                ShortNameList: ['sln', 'solution'], DefaultName: 'Solution1', Classifications: ['Solution'],
            }],
        }));
        expect(solution).toMatchObject({ type: 'solution', shortName: 'sln', defaultName: 'Solution1', language: undefined });
    });

    it('turns parameters into options with their CLI names, without hidden and built-in ones', () => {
        const options = find('webapi').options;
        expect(options.map(o => o.name)).not.toEqual(expect.arrayContaining(['name', 'language', 'type', 'use-minimal-apis']));
        expect(options.find(o => o.name === 'auth')).toMatchObject({
            type: 'choice', defaultValue: 'None', label: 'The type of authentication to use',
            choices: expect.arrayContaining([{ value: 'None', description: 'No authentication' }]),
        });
        expect(options.find(o => o.name === 'use-controllers')).toMatchObject({ type: 'bool', defaultValue: 'false' });
        expect(options.find(o => o.name === 'framework')).toMatchObject({ type: 'choice', defaultValue: 'net10.0' });
        expect(options.find(o => o.name === 'client-id')).toMatchObject({ type: 'text' });
        expect(find('apicontroller').options.map(o => [o.name, o.type])).toEqual([['namespace', 'text'], ['actions', 'bool']]);
    });
});

describe('optionArgs', () => {
    const webapi: TemplateInfo = find('webapi');

    it('passes only values that differ from the default', () => {
        expect(optionArgs(webapi.options, { auth: 'None', 'use-controllers': true, 'no-https': false, framework: 'net8.0', domain: 'qualified.domain.name' }))
            .toEqual(['--framework', 'net8.0', '--use-controllers', 'true']);
        expect(optionArgs(webapi.options, {})).toEqual([]);
    });

    it('can switch defaults off', () => {
        const options = [{ name: 'flag', symbol: 'Flag', type: 'bool' as const, label: '', defaultValue: 'true' }];
        expect(optionArgs(options, { flag: false })).toEqual(['--flag', 'false']);
    });
});

describe('readTemplates (review A6-7)', () => {
    it('runs dotnet in the solution folder, where global.json picks the SDK', async () => {
        const calls: { args: string[]; cwd?: string }[] = [];
        vi.resetModules();
        vi.doMock('child_process', () => ({
            execFile: (_file: string, args: string[], options: { cwd?: string }, callback: (error: null, stdout: string) => void) => {
                calls.push({ args, cwd: options.cwd });
                callback(null, '');
            },
        }));
        const { readTemplates } = (await import('../../../../services/templates/templateCache'));
        try {
            await readTemplates('/repo/sdk8');
            await readTemplates('/repo/sdk8');
            await readTemplates('/repo/sdk10');
        } finally {
            vi.doUnmock('child_process');
        }

        // Every call runs in its folder (no cache file exists here, so nothing is kept between calls)
        expect(calls.map(call => call.cwd)).toEqual(['/repo/sdk8', '/repo/sdk8', '/repo/sdk8', '/repo/sdk8', '/repo/sdk10', '/repo/sdk10']);
    });

    // The .NET CLI keeps the template engine's folder under DOTNET_CLI_HOME when it is set, under the home folder otherwise
    it.each([
        ['the home folder', undefined, path.join(os.homedir(), '.templateengine', 'dotnetcli', '10.0.100', 'templatecache.json')],
        ['DOTNET_CLI_HOME when it is set', path.join(os.tmpdir(), 'cli-home'), path.join(os.tmpdir(), 'cli-home', '.templateengine', 'dotnetcli', '10.0.100', 'templatecache.json')],
    ])('reads the cache that dotnet new list wrote, in %s', async (where, cliHome, expected) => {
        const read: string[] = [];
        const saved = process.env.DOTNET_CLI_HOME;
        if (cliHome === undefined) delete process.env.DOTNET_CLI_HOME; else process.env.DOTNET_CLI_HOME = cliHome;
        vi.resetModules();
        vi.doMock('child_process', () => ({
            execFile: (_file: string, args: string[], _options: unknown, callback: (error: null, stdout: string) => void) =>
                callback(null, args[0] === '--version' ? '10.0.100\n' : ''),
        }));
        const readFile = vi.spyOn(fs.promises, 'readFile').mockImplementation(async file => { read.push(String(file)); return '{"TemplateInfo":[]}'; });
        const { readTemplates } = (await import('../../../../services/templates/templateCache'));
        try {
            await readTemplates(`/repo/home-${where}`);
        } finally {
            vi.doUnmock('child_process');
            readFile.mockRestore();
            if (saved === undefined) delete process.env.DOTNET_CLI_HOME; else process.env.DOTNET_CLI_HOME = saved;
        }
        expect(read).toEqual([expected]);
    });
});

describe('template names in VS Code\'s language (vscode-solution-explorer\'s #231: Klassenbibliothek in an English VS Code)', () => {
    it('maps VS Code\'s language to the .NET CLI\'s culture', () => {
        expect(cliLanguage('en')).toBe('en');
        expect(cliLanguage('de')).toBe('de');
        expect(cliLanguage('zh-cn')).toBe('zh-Hans');
        expect(cliLanguage('zh-tw')).toBe('zh-Hant');
        expect(cliLanguage('pt-br')).toBe('pt-BR');
        expect(cliLanguage('qps-ploc')).toBe('en');
    });

    it('dotnet new list writes the template cache in that language', async () => {
        const envs: (string | undefined)[] = [];
        vi.resetModules();
        vi.doMock('child_process', () => ({
            execFile: (_file: string, _args: string[], options: { env?: NodeJS.ProcessEnv }, callback: (error: null, stdout: string) => void) => {
                envs.push(options.env?.DOTNET_CLI_UI_LANGUAGE);
                callback(null, '');
            },
        }));
        const { readTemplates } = (await import('../../../../services/templates/templateCache'));
        try {
            await readTemplates('/repo/lang', 'zh-cn');
        } finally {
            vi.doUnmock('child_process');
        }
        expect(envs).toEqual(['zh-Hans', 'zh-Hans']);
    });

    it('the wizard\'s dotnet new runs get the same culture, so the cache is not rewritten each time', () => {
        expect(cliLanguageEnv('zh-cn').DOTNET_CLI_UI_LANGUAGE).toBe('zh-Hans');
        expect(cliLanguageEnv('en').DOTNET_CLI_UI_LANGUAGE).toBe('en');
        expect(cliLanguageEnv(undefined)).toBe(process.env);
    });
});

// Another dotnet new (the wizard's, a terminal's, another window's) rewrites the cache when it runs in another UI language:
// read meanwhile, the JSON is cut off, and the wizard showed no templates
describe('readTemplates while another dotnet new rewrites the cache', () => {
    const valid = JSON.stringify({ TemplateInfo: [{ Identity: 'Console', Name: 'Console App', ShortNameList: ['console'], TagsCollection: { language: 'C#', type: 'project' } }] });

    async function readTwice(contents: (attempt: number) => string, folder: string) {
        let reads = 0;
        vi.resetModules();
        vi.doMock('child_process', () => ({
            execFile: (_file: string, args: string[], _options: unknown, callback: (error: null, stdout: string) => void) =>
                callback(null, args[0] === '--version' ? '10.0.100\n' : ''),
        }));
        const readFile = vi.spyOn(fs.promises, 'readFile').mockImplementation(async () => contents(++reads));
        const { readTemplates } = (await import('../../../../services/templates/templateCache'));
        try {
            const first: TemplateInfo[] = await readTemplates(folder);
            const second: TemplateInfo[] = await readTemplates(folder);
            return { first, second, reads };
        } finally {
            vi.doUnmock('child_process');
            readFile.mockRestore();
        }
    }

    it('reads the cache again when the JSON is cut off', async () => {
        const { first, second, reads } = await readTwice(attempt => attempt === 1 ? valid.slice(0, 40) : valid, '/repo/cut-off');
        expect(first.map(t => t.shortName)).toEqual(['console']);
        // Kept for the session once it was read whole
        expect(second).toBe(first);
        expect(reads).toBe(2);
    });

    it('also after empty reads (the file was just truncated)', async () => {
        const { first } = await readTwice(attempt => attempt < 3 ? '' : valid, '/repo/empty');
        expect(first.map(t => t.shortName)).toEqual(['console']);
    });

    it('a cache that stays broken gives no templates, without throwing, and the empty list is not kept', async () => {
        const { first, second, reads } = await readTwice(() => valid.slice(0, 40), '/repo/broken');
        expect(first).toEqual([]);
        expect(second).toEqual([]);
        // Three tries per call: the second call read again
        expect(reads).toBe(6);
    });
});

