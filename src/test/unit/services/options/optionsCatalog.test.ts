// The Options tab's pages and controls, built from package.json's contributes.configuration
import * as fs from 'fs';
import * as path from 'path';
import {
    OPTION_PAGES, OTHER_PAGE, controlOf, optionValue, pageOf, pageTree, readOptionDefinitions, titleOf, valueToWrite,
} from '../../../../services/options/optionsCatalog';

const root = path.join(__dirname, '../../../../..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const bundle = (file: string) => JSON.parse(fs.readFileSync(path.join(root, 'l10n', file), 'utf8')) as Record<string, string>;

describe('pages', () => {
    test('settings land on Visual Studio\'s pages by their key', () => {
        expect(pageOf('shinobi.solutionExplorer.previewSelectedItems')).toEqual(['Projects and Solutions', 'General']);
        expect(pageOf('shinobi.solution.offerSlnxConversion')).toEqual(['Projects and Solutions', 'General']);
        expect(pageOf('shinobi.build.maxCpuCount')).toEqual(['Projects and Solutions', 'Build and Run']);
        expect(pageOf('shinobi.nuget.includePrerelease')).toEqual(['NuGet Package Manager', 'General']);
        expect(pageOf('shinobi.nuget.packageSources')).toEqual(['NuGet Package Manager', 'Package Sources']);
        expect(pageOf('shinobi.tests.verbosity')).toEqual(['Test', 'General']);
        expect(pageOf('shinobi.debug.console')).toEqual(['Debugging', 'General']);
    });

    test('a key no page knows goes to Other, so a new setting still shows', () => {
        expect(pageOf('shinobi.somethingNew.flag')).toEqual(OTHER_PAGE);
    });

    test('every setting of package.json lands on a named page (not Other)', () => {
        const definitions = readOptionDefinitions(manifest.contributes.configuration);
        expect(definitions.length).toBeGreaterThan(15);
        expect(definitions.filter(definition => definition.page === OTHER_PAGE).map(definition => definition.key)).toEqual([]);
        const named = OPTION_PAGES.map(page => page.join('/'));
        expect(definitions.filter(definition => !named.includes(definition.page.join('/'))).map(definition => definition.key)).toEqual([]);
    });

    test('every page and every title has its text in every language', () => {
        const definitions = readOptionDefinitions(manifest.contributes.configuration);
        const texts = new Set([...OPTION_PAGES.flat(), ...OTHER_PAGE, ...definitions.map(definition => definition.title)]);
        const { LANGUAGES } = require(path.join(root, 'scripts/languages.js')) as { LANGUAGES: { code: string }[] };
        for (const file of ['bundle.l10n.json', ...LANGUAGES.map(({ code }) => `bundle.l10n.${code}.json`)]) {
            const translations = bundle(file);
            expect([...texts].filter(text => !(text in translations))).toEqual([]);
        }
    });

    test('the tree follows the page order and only has pages with settings', () => {
        const definitions = readOptionDefinitions(manifest.contributes.configuration);
        const tree = pageTree(definitions);
        expect(tree[0].title).toBe('Projects and Solutions');
        expect(tree[0].children.map(child => child.title)).toEqual(['General', 'Build and Run']);
        expect(tree[0].children[0].id).toBe('Projects and Solutions/General');
        expect(tree.map(node => node.title)).not.toContain('Other');
    });
});

describe('titles', () => {
    test('Visual Studio\'s wording where it has the option', () => {
        expect(titleOf('shinobi.build.maxCpuCount')).toBe('Maximum number of parallel project builds');
        expect(titleOf('shinobi.solutionExplorer.trackActiveItem')).toBe('Track Active Item in Solution Explorer');
    });

    test('otherwise the key\'s last part in words', () => {
        expect(titleOf('shinobi.somethingNew.showAllTheThings')).toBe('Show all the things');
    });
});

describe('controls', () => {
    test('by type', () => {
        expect(controlOf({ type: 'boolean' })).toBe('boolean');
        expect(controlOf({ type: 'string', enum: ['a', 'b'] })).toBe('enum');
        expect(controlOf({ type: 'string' })).toBe('string');
        expect(controlOf({ type: 'integer' })).toBe('number');
        expect(controlOf({ type: ['integer', 'null'] })).toBe('number');
        expect(controlOf({ type: 'array' })).toBe('json');
        expect(controlOf({ type: 'object' })).toBe('json');
        expect(controlOf({})).toBe('json');
    });

    test('a definition carries what its control needs', () => {
        const [location, cpus, disabled] = readOptionDefinitions([{
            title: 'Solution Explorer',
            properties: {
                'shinobi.solutionExplorer.location': {
                    type: 'string', enum: ['sidebar', 'explorer'], enumDescriptions: ['Left', 'In the Explorer'], default: 'sidebar', description: 'Where',
                },
                'shinobi.build.maxCpuCount': { type: ['integer', 'null'], default: null, minimum: 1, markdownDescription: 'How *many*' },
                'shinobi.refactorings.disabled': { type: 'array', default: [], markdownDescription: 'Off', scope: 'application' },
                'shinobi.old': { type: 'boolean', deprecationMessage: 'gone' },
            },
        }]);
        expect(location).toMatchObject({
            key: 'shinobi.solutionExplorer.location', control: 'enum', default: 'sidebar', description: 'Where', userOnly: false,
            choices: [{ value: 'sidebar', description: 'Left' }, { value: 'explorer', description: 'In the Explorer' }],
        });
        expect(cpus).toMatchObject({ control: 'number', integer: true, nullable: true, minimum: 1, description: 'How *many*' });
        expect(disabled).toMatchObject({ control: 'json', userOnly: true });
        // A deprecated setting is not shown, as in VS Code's Settings editor
        expect(readOptionDefinitions([{ properties: { 'shinobi.old': { type: 'boolean', deprecationMessage: 'gone' } } }])).toEqual([]);
    });
});

describe('values', () => {
    test('the value shown and where it comes from', () => {
        expect(optionValue({ defaultValue: true }, 'user')).toEqual({ value: true, origin: 'default', own: false, overriddenByWorkspace: false });
        expect(optionValue({ defaultValue: true, globalValue: false }, 'user')).toEqual({ value: false, origin: 'user', own: true, overriddenByWorkspace: false });
        expect(optionValue({ defaultValue: true, globalValue: false, workspaceValue: true }, 'user'))
            .toEqual({ value: false, origin: 'user', own: true, overriddenByWorkspace: true });
        expect(optionValue({ defaultValue: true, globalValue: false }, 'workspace')).toEqual({ value: false, origin: 'user', own: false, overriddenByWorkspace: false });
        expect(optionValue({ defaultValue: true, globalValue: false, workspaceValue: true }, 'workspace'))
            .toEqual({ value: true, origin: 'workspace', own: true, overriddenByWorkspace: false });
    });

    test('picking what the scope inherits removes its entry instead of repeating it', () => {
        expect(valueToWrite({ defaultValue: true, globalValue: false }, 'user', true)).toBeUndefined();
        expect(valueToWrite({ defaultValue: true }, 'user', false)).toBe(false);
        expect(valueToWrite({ defaultValue: true, globalValue: false }, 'workspace', false)).toBeUndefined();
        expect(valueToWrite({ defaultValue: true, globalValue: false }, 'workspace', true)).toBe(true);
        expect(valueToWrite({ defaultValue: ['a'] }, 'user', ['a'])).toBeUndefined();
    });
});
