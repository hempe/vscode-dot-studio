import { parseJsonc, removeArrayItems, upsertArrayItem } from '../../../core/jsonc';

const isStartup = (item: any) => item?.name === 'Startup';

describe('parseJsonc', () => {
    it('reads a file that starts with a byte order mark (Visual Studio writes launchSettings.json with one)', () => {
        expect(parseJsonc('\uFEFF{ "profiles": { "a": {} } }')).toEqual({ value: { profiles: { a: {} } }, errors: [], errorOffsets: [] });
    });

    it('parses comments and trailing commas', () => {
        const result = parseJsonc(`{
            // comment
            "version": "0.2.0", /* block */
            "configurations": [],
        }`);

        expect(result.errors).toEqual([]);
        expect(result.value).toEqual({ version: '0.2.0', configurations: [] });
    });

    it('reports syntax errors', () => {
        const result = parseJsonc('{ "configurations": [ }');

        expect(result.errors.length).toBeGreaterThan(0);
    });
});

describe('upsertArrayItem', () => {
    const startup = { name: 'Startup', type: 'coreclr' };

    it('keeps comments and other entries when inserting', () => {
        const text = `{
    // my configs
    "version": "0.2.0",
    "configurations": [
        {
            "name": "Attach", // keep me
            "type": "coreclr",
        },
    ]
}`;

        const updated = upsertArrayItem(text, 'configurations', isStartup, startup, 'first');

        expect(updated).toContain('// my configs');
        expect(updated).toContain('// keep me');
        expect(parseJsonc(updated).value.configurations.map((c: any) => c.name)).toEqual(['Startup', 'Attach']);
    });

    it('replaces an existing entry in place', () => {
        const text = `{
    "configurations": [
        { "name": "Attach" },
        { "name": "Startup", "type": "old" }, // startup
        { "name": "Other" }
    ]
}`;

        const updated = upsertArrayItem(text, 'configurations', isStartup, startup, 'first');
        const configs = parseJsonc(updated).value.configurations;

        expect(configs.map((c: any) => c.name)).toEqual(['Attach', 'Startup', 'Other']);
        expect(configs[1].type).toBe('coreclr');
        expect(updated).toContain('// startup');
    });

    it('appends when position is last', () => {
        const text = '{ "tasks": [ { "label": "build" } ] }';

        const updated = upsertArrayItem(text, 'tasks', (t: any) => t?.label === 'StartupPreBuild', { label: 'StartupPreBuild' }, 'last');

        expect(parseJsonc(updated).value.tasks.map((t: any) => t.label)).toEqual(['build', 'StartupPreBuild']);
    });

    it('creates the array when it is missing', () => {
        const updated = upsertArrayItem('{ "version": "0.2.0" }', 'configurations', isStartup, startup, 'first');

        expect(parseJsonc(updated).value).toEqual({ version: '0.2.0', configurations: [startup] });
    });

    it('leaves the text unchanged when the entry is already up to date', () => {
        const text = `{
    "configurations": [
        { "name": "Startup", "type": "coreclr" }
    ]
}`;

        expect(upsertArrayItem(text, 'configurations', isStartup, startup, 'first')).toBe(text);
    });

    it('keeps tab indentation', () => {
        const text = '{\n\t"configurations": [\n\t\t{ "name": "Attach" }\n\t]\n}';

        const updated = upsertArrayItem(text, 'configurations', isStartup, startup, 'first');

        expect(updated).toMatch(/\n\t\t\{/);
        expect(updated).not.toMatch(/\n {2}/);
    });
});

describe("upsertArrayItem with owned keys (a user's own properties survive a rewrite)", () => {
    const owned = ['name', 'type', 'program', 'args', 'launchSettingsProfile'];
    const text = `{
    "configurations": [
        {
            "name": "Startup",
            "type": "coreclr",
            "program": "old.dll",
            "launchSettingsProfile": "http",
            // mine: step into framework code
            "justMyCode": false,
            "symbolOptions": { "searchMicrosoftSymbolServer": true }
        }
    ]
}`;

    it('replaces the owned keys and keeps the others with their comments', () => {
        const updated = upsertArrayItem(text, 'configurations', isStartup,
            { name: 'Startup', type: 'coreclr', program: 'new.dll', launchSettingsProfile: 'https' }, 'first', owned);

        const [config] = parseJsonc(updated).value.configurations;
        expect(config).toEqual({
            name: 'Startup', type: 'coreclr', program: 'new.dll', launchSettingsProfile: 'https',
            justMyCode: false, symbolOptions: { searchMicrosoftSymbolServer: true },
        });
        expect(updated).toContain('// mine: step into framework code');
    });

    it('removes an owned key the new entry no longer has, and adds a new one', () => {
        const updated = upsertArrayItem(text, 'configurations', isStartup,
            { name: 'Startup', type: 'coreclr', program: 'old.dll', args: [] }, 'first', owned);

        const [config] = parseJsonc(updated).value.configurations;
        expect(config).toEqual({ name: 'Startup', type: 'coreclr', program: 'old.dll', args: [], justMyCode: false, symbolOptions: { searchMicrosoftSymbolServer: true } });
    });

    it('a key the new entry has counts as owned even when it is not listed', () => {
        const updated = upsertArrayItem(text, 'configurations', isStartup,
            { name: 'Startup', type: 'coreclr', program: 'old.dll', launchSettingsProfile: 'http', justMyCode: true }, 'first', owned);

        expect(parseJsonc(updated).value.configurations[0].justMyCode).toBe(true);
    });

    it('leaves the text unchanged when the owned keys are up to date', () => {
        expect(upsertArrayItem(text, 'configurations', isStartup,
            { name: 'Startup', type: 'coreclr', program: 'old.dll', launchSettingsProfile: 'http' }, 'first', owned)).toBe(text);
    });

    it('owned keys can depend on the entry being replaced', () => {
        const ownedFor = (existing: any) => existing?.type === 'mono' ? [...owned, 'env'] : owned;
        const withEnv = (type: string) => `{ "configurations": [ { "name": "Startup", "type": "${type}", "env": { "A": "1" } } ] }`;

        const fromMono = parseJsonc(upsertArrayItem(withEnv('mono'), 'configurations', isStartup, { name: 'Startup', type: 'coreclr' }, 'first', ownedFor));
        const fromCoreclr = parseJsonc(upsertArrayItem(withEnv('coreclr'), 'configurations', isStartup, { name: 'Startup', type: 'coreclr' }, 'first', ownedFor));

        expect(fromMono.value.configurations[0].env).toBeUndefined();
        expect(fromCoreclr.value.configurations[0].env).toEqual({ A: '1' });
    });

    it('replaces an entry that is not an object as a whole', () => {
        const updated = upsertArrayItem('{ "tasks": [ "StartupPreBuild" ] }', 'tasks', (t: any) => t === 'StartupPreBuild' || t?.label === 'StartupPreBuild',
            { label: 'StartupPreBuild' }, 'last', ['label']);
        expect(parseJsonc(updated).value.tasks).toEqual([{ label: 'StartupPreBuild' }]);
    });
});

describe('removeArrayItems', () => {
    const text = `{
    // my configs
    "configurations": [
        { "name": "Startup" },
        { "name": "Mine" },
        { "name": "Profile: Api" }
    ]
}
`;

    it('removes the matching items and keeps comments and the others', () => {
        const updated = removeArrayItems(text, 'configurations', item => item?.name !== 'Mine');

        expect(updated).toContain('// my configs');
        expect(parseJsonc(updated).value).toEqual({ configurations: [{ name: 'Mine' }] });
    });

    it('returns the text unchanged when nothing matches or the array is missing', () => {
        expect(removeArrayItems(text, 'configurations', () => false)).toBe(text);
        expect(removeArrayItems(text, 'compounds', () => true)).toBe(text);
    });
});
