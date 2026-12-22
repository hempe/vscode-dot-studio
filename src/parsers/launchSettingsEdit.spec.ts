// Ported from jomblebee/csharp-solution-explorer (MIT, Copyright (c) 2026 jomblebee): test/solutionExplorer/parsers/launchSettingsWriter.test.ts
import {
    applyLaunchSettingsEdit,
    LaunchSettingsUnreadableError,
    EditableProfileFields,
    LaunchSettingsEdit,
} from './launchSettingsEdit';
import { parseLaunchSettings } from './launchSettingsRead';
import { buildFieldChange } from '../services/debug/launch/launchProfileEdits';

/** A minimal, valid editable-fields object with the given overrides. */
function fields(overrides: Partial<EditableProfileFields> = {}): EditableProfileFields {
    return {
        commandName: 'Project',
        launchBrowser: false,
        // the default: a profile without the key shows its messages
        dotnetRunMessages: true,
        environmentVariables: {},
        ...overrides,
    };
}

/** Builds a single-profile edit from a name and its fields. */
function editOf(name: string, f: EditableProfileFields, extra: Partial<LaunchSettingsEdit> = {}): LaunchSettingsEdit {
    return { order: [name], profiles: { [name]: f }, ...extra };
}

const BOM = '\uFEFF';

type ParsedLaunchSettings = {
    profiles: Record<string, Record<string, unknown>>;
} & Record<string, unknown>;

/** Parses writer output, tolerating the UTF-8 BOM it prepends to freshly scaffolded files. */
function parseOut(text: string): ParsedLaunchSettings {
    return JSON.parse(text.startsWith(BOM) ? text.slice(BOM.length) : text);
}

describe('applyLaunchSettingsEdit', () => {
    it('preserves unknown top-level and per-profile keys when editing one field', () => {
        const original = JSON.stringify(
            {
                $schema: 'http://json.schemastore.org/launchsettings.json',
                iisSettings: { windowsAuthentication: false, iisExpress: { applicationUrl: 'http://localhost:1234' } },
                profiles: {
                    http: {
                        commandName: 'Project',
                        dotnetRunMessages: true,
                        applicationUrl: 'http://localhost:5000',
                        nativeDebugging: true,
                        use64BitIISExpress: false,
                    },
                },
            },
            null,
            2,
        );

        const result = applyLaunchSettingsEdit(
            original,
            editOf('http', fields({ commandName: 'Project', dotnetRunMessages: true, applicationUrl: 'http://localhost:9999' })),
        );
        const data = JSON.parse(result);

        expect(data.$schema).toBe('http://json.schemastore.org/launchsettings.json');
        expect(data.iisSettings).toEqual({
            windowsAuthentication: false,
            iisExpress: { applicationUrl: 'http://localhost:1234' },
        });
        expect(data.profiles.http.nativeDebugging).toBe(true);
        expect(data.profiles.http.use64BitIISExpress).toBe(false);
        expect(data.profiles.http.applicationUrl).toBe('http://localhost:9999');
    });

    it('leaves other profiles untouched', () => {
        const original = JSON.stringify({
            profiles: {
                a: { commandName: 'Project', applicationUrl: 'http://a' },
                b: { commandName: 'Executable', executablePath: 'dotnet', weirdKey: 42 },
            },
        });

        const result = applyLaunchSettingsEdit(original, {
            order: ['a', 'b'],
            profiles: {
                a: fields({ applicationUrl: 'http://changed' }),
                b: fields({ commandName: 'Executable', executablePath: 'dotnet' }),
            },
        });
        const data = JSON.parse(result);

        expect(data.profiles.a.applicationUrl).toBe('http://changed');
        expect(data.profiles.b.weirdKey).toBe(42);
        expect(data.profiles.b.executablePath).toBe('dotnet');
    });

    it('deletes optional string keys when cleared to empty', () => {
        const original = JSON.stringify({
            profiles: { http: { commandName: 'Project', applicationUrl: 'http://localhost:5000', launchUrl: 'swagger' } },
        });

        const result = applyLaunchSettingsEdit(
            original,
            editOf('http', fields({ applicationUrl: '', launchUrl: undefined })),
        );
        const http = JSON.parse(result).profiles.http;

        expect('applicationUrl' in http).toBe(false);
        expect('launchUrl' in http).toBe(false);
    });

    it('writes launchBrowser only when true', () => {
        const on = parseOut(applyLaunchSettingsEdit('', editOf('p', fields({ launchBrowser: true })))).profiles.p;
        const off = parseOut(applyLaunchSettingsEdit('', editOf('p', fields({ launchBrowser: false })))).profiles.p;

        expect(on.launchBrowser).toBe(true);
        expect('launchBrowser' in off).toBe(false);
    });

    it('preserves an explicit dotnetRunMessages; without the key writes it only when false (the default is true)', () => {
        const explicit = JSON.stringify({ profiles: { p: { commandName: 'Project', dotnetRunMessages: false } } });
        const kept = JSON.parse(
            applyLaunchSettingsEdit(explicit, editOf('p', fields({ dotnetRunMessages: false }))),
        ).profiles.p;
        expect(kept.dotnetRunMessages).toBe(false);

        const fresh = parseOut(applyLaunchSettingsEdit('', editOf('p', fields({ dotnetRunMessages: true })))).profiles.p;
        expect('dotnetRunMessages' in fresh).toBe(false);
    });

    it('writes dotnetRunMessages false when it is turned off on a profile without the key (the box would tick itself again)', () => {
        const absent = JSON.stringify({ profiles: { p: { commandName: 'Project' } } }, null, 2);
        const off = JSON.parse(applyLaunchSettingsEdit(absent, editOf('p', fields({ dotnetRunMessages: false })))).profiles.p;
        expect(off.dotnetRunMessages).toBe(false);
        // read back, the page shows it off
        const read = parseLaunchSettings(applyLaunchSettingsEdit(absent, editOf('p', fields({ dotnetRunMessages: false }))));
        expect(read.profiles[0].dotnetRunMessages).toBe(false);
    });

    it('adds environmentVariables and drops the key when empty', () => {
        const withEnv = parseOut(
            applyLaunchSettingsEdit('', editOf('p', fields({ environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' } }))),
        ).profiles.p;
        expect(withEnv.environmentVariables).toEqual({ ASPNETCORE_ENVIRONMENT: 'Development' });

        const original = JSON.stringify({ profiles: { p: { commandName: 'Project', environmentVariables: { X: '1' } } } });
        const cleared = JSON.parse(applyLaunchSettingsEdit(original, editOf('p', fields()))).profiles.p;
        expect('environmentVariables' in cleared).toBe(false);
    });

    it('adds a new profile appended in order', () => {
        const original = JSON.stringify({ profiles: { a: { commandName: 'Project' } } });
        const result = applyLaunchSettingsEdit(original, {
            order: ['a', 'b'],
            profiles: { a: fields(), b: fields({ applicationUrl: 'http://b' }) },
        });

        expect(Object.keys(JSON.parse(result).profiles)).toEqual(['a', 'b']);
        expect(JSON.parse(result).profiles.b.applicationUrl).toBe('http://b');
    });

    it('renames a profile while keeping its unknown keys and order', () => {
        const original = JSON.stringify({
            profiles: {
                first: { commandName: 'Project', applicationUrl: 'http://a', nativeDebugging: true },
                second: { commandName: 'Project' },
            },
        });

        const result = applyLaunchSettingsEdit(original, {
            order: ['renamed', 'second'],
            profiles: { renamed: fields({ applicationUrl: 'http://a' }), second: fields() },
            renames: { renamed: 'first' },
        });
        const data = JSON.parse(result);

        expect(Object.keys(data.profiles)).toEqual(['renamed', 'second']);
        expect(data.profiles.renamed.nativeDebugging).toBe(true);
        expect('first' in data.profiles).toBe(false);
    });

    it('deletes a profile by omitting it from the edit', () => {
        const original = JSON.stringify({
            profiles: { keep: { commandName: 'Project' }, drop: { commandName: 'Project' } },
        });

        const result = applyLaunchSettingsEdit(original, editOf('keep', fields()));

        expect(Object.keys(JSON.parse(result).profiles)).toEqual(['keep']);
    });

    it('scaffolds a new file with schema, BOM, 2-space indent and trailing newline', () => {
        const result = applyLaunchSettingsEdit('', editOf('http', fields({ applicationUrl: 'http://localhost:5000' })));

        expect(result.startsWith(BOM)).toBeTruthy();
        const body = result.slice(BOM.length);
        expect(body.endsWith('\n')).toBeTruthy();
        expect(body).toMatch(/\n  "profiles": \{/);

        const data = JSON.parse(body);
        expect(data.$schema).toBe('http://json.schemastore.org/launchsettings.json');
        expect(data.profiles.http.applicationUrl).toBe('http://localhost:5000');
    });

    it('retains a BOM present in the original and none when absent', () => {
        const withBom = applyLaunchSettingsEdit(BOM + JSON.stringify({ profiles: { p: { commandName: 'Project' } } }), editOf('p', fields()));
        const without = applyLaunchSettingsEdit(JSON.stringify({ profiles: { p: { commandName: 'Project' } } }), editOf('p', fields()));

        expect(withBom.startsWith(BOM)).toBeTruthy();
        expect(without.startsWith(BOM)).toBe(false);
    });

    it('round-trips through the reader to the intended model', () => {
        const result = applyLaunchSettingsEdit(
            '',
            editOf(
                'https',
                fields({
                    commandName: 'Project',
                    commandLineArgs: '--urls https://localhost:7000',
                    applicationUrl: 'https://localhost:7000',
                    launchBrowser: true,
                    dotnetRunMessages: true,
                    environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' },
                }),
            ),
        );

        const parsed = parseLaunchSettings(result);
        expect(parsed.profiles.length).toBe(1);
        const profile = parsed.profiles[0];
        expect(profile.name).toBe('https');
        expect(profile.commandName).toBe('Project');
        expect(profile.applicationUrl).toBe('https://localhost:7000');
        expect(profile.launchBrowser).toBe(true);
        expect(profile.environmentVariables).toEqual({ ASPNETCORE_ENVIRONMENT: 'Development' });
    });

    const commented = [
        '{',
        '    // the profiles of this project',
        '    "profiles": {',
        '        /* the web one */',
        '        "http": {',
        '            "commandName": "Project",',
        '            "applicationUrl": "http://localhost:5000",',
        '            "nativeDebugging": true',
        '        },',
        '        "other": {',
        '            "commandName": "Project"',
        '        }',
        '    }',
        '}',
        '',
    ].join('\n');

    it('keeps comments when editing one field of one profile', () => {
        const result = applyLaunchSettingsEdit(commented, {
            order: ['http', 'other'],
            profiles: { http: fields({ applicationUrl: 'http://localhost:6000' }), other: fields() },
        });

        expect(result).toContain('// the profiles of this project');
        expect(result).toContain('/* the web one */');
        expect(result).toContain('"applicationUrl": "http://localhost:6000"');
    });

    it('changes only the edited line', () => {
        const result = applyLaunchSettingsEdit(commented, {
            order: ['http', 'other'],
            profiles: { http: fields({ applicationUrl: 'http://localhost:6000' }), other: fields() },
        });

        const before = commented.split('\n');
        const after = result.split('\n');
        expect(after.length).toBe(before.length);
        const changed = before.map((line, i) => (line === after[i] ? -1 : i)).filter(i => i >= 0);
        expect(changed).toEqual([6]);
        expect(after[6]).toBe('            "applicationUrl": "http://localhost:6000",');
    });

    it('renames a profile in place, keeping its position, comments and unknown keys', () => {
        const result = applyLaunchSettingsEdit(commented, {
            order: ['renamed', 'other'],
            profiles: { renamed: fields({ applicationUrl: 'http://localhost:5000' }), other: fields() },
            renames: { renamed: 'http' },
        });

        expect(result).toBe(commented.replace('"http": {', '"renamed": {'));
    });

    it('keeps a tab indented file tab indented when a key is added', () => {
        const tabs = '{\n\t"profiles": {\n\t\t"p": {\n\t\t\t"commandName": "Project"\n\t\t}\n\t}\n}\n';
        const result = applyLaunchSettingsEdit(tabs, editOf('p', fields({ applicationUrl: 'http://a' })));

        expect(result).toBe('{\n\t"profiles": {\n\t\t"p": {\n\t\t\t"commandName": "Project",\n\t\t\t"applicationUrl": "http://a"\n\t\t}\n\t}\n}\n');
    });

    it('leaves an untouched file byte identical', () => {
        const result = applyLaunchSettingsEdit(commented, {
            order: ['http', 'other'],
            profiles: { http: fields({ applicationUrl: 'http://localhost:5000' }), other: fields() },
        });

        expect(result).toBe(commented);
    });

    it('refuses a file it cannot read instead of replacing it', () => {
        expect(() => applyLaunchSettingsEdit('{ "profiles": { "p": ', editOf('p', fields()))).toThrow(LaunchSettingsUnreadableError);
        expect(() => applyLaunchSettingsEdit('{ "profiles": { "p": ', editOf('p', fields()))).toThrow(/launchSettings.json cannot be read: /);
    });

    it.each([
        ['{\n  "profiles": { "p": ', 'launchSettings.json cannot be read: a syntax error at line {0}.', ['2']],
        ['[]', 'launchSettings.json cannot be read: the top level is not an object.', []],
        ['{ "profiles": [] }', 'launchSettings.json cannot be read: "profiles" is not an object.', []],
        ['{ "profiles": { "q": "text" } }', 'launchSettings.json cannot be read: the profile {0} is not an object.', ['q']],
    ])('says why %j cannot be read as a message key with its arguments (translated where shown)', (text, messageKey, messageArgs) => {
        let error: unknown;
        try {
            applyLaunchSettingsEdit(text, editOf('p', fields()));
        } catch (thrown) {
            error = thrown;
        }
        expect(error).toBeInstanceOf(LaunchSettingsUnreadableError);
        expect(error).toMatchObject({ messageKey, messageArgs });
    });

    it('does not rewrite a numeric environment value the reader gave as text', () => {
        const original = '{\n    "profiles": {\n        "p": {\n            "commandName": "Project",\n            "environmentVariables": { "PORT": 5000 }\n        }\n    }\n}\n';
        const result = applyLaunchSettingsEdit(original, editOf('p', fields({ environmentVariables: { PORT: '5000' }, applicationUrl: 'http://a' })));

        expect(result).toMatch(/"PORT": 5000\s/);
        expect(result).toContain('"applicationUrl": "http://a"');
    });
    it('leaves an untouched profile byte identical, keys the reader drops included, when another one is edited', () => {
        const profileA = '"A": { "commandName": "Project", "launchBrowser": false, "commandLineArgs": "", "environmentVariables": {} }';
        const original = `{\n  "profiles": {\n    ${profileA},\n    "B": {\n      "commandName": "Project"\n    }\n  }\n}\n`;
        const edit = buildFieldChange(parseLaunchSettings(original), 'B', f => { f.commandLineArgs = '--verbose'; });

        const result = applyLaunchSettingsEdit(original, edit);

        expect(result).toContain(`    ${profileA},\n`);
        expect(parseOut(result).profiles.B.commandLineArgs).toBe('--verbose');
    });

    it('edits only the changed key of a profile, keeping its other keys the reader drops', () => {
        const original = '{\n  "profiles": {\n    "A": { "commandName": "Project", "launchBrowser": false, "commandLineArgs": "" }\n  }\n}\n';
        const edit = buildFieldChange(parseLaunchSettings(original), 'A', f => { f.launchUrl = 'swagger'; });

        const result = parseOut(applyLaunchSettingsEdit(original, edit)).profiles.A;

        expect(result).toEqual({ commandName: 'Project', launchBrowser: false, commandLineArgs: '', launchUrl: 'swagger' });
    });
    it('swaps the names of two profiles, each keeping its own keys', () => {
        const original = '{\n  "profiles": {\n    "A": { "commandName": "Project", "a": 1 },\n    "B": { "commandName": "Executable", "b": 2 }\n  }\n}\n';
        const result = applyLaunchSettingsEdit(original, {
            order: ['B', 'A'],
            profiles: { B: fields({ commandName: 'Project' }), A: fields({ commandName: 'Executable' }) },
            renames: { B: 'A', A: 'B' },
        });

        expect(result).toBe('{\n  "profiles": {\n    "B": { "commandName": "Project", "a": 1 },\n    "A": { "commandName": "Executable", "b": 2 }\n  }\n}\n');
    });

    it('refuses a file whose profiles is not an object instead of replacing it', () => {
        expect(() => applyLaunchSettingsEdit('{ "profiles": [] }', editOf('p', fields()))).toThrow(LaunchSettingsUnreadableError);
        expect(() => applyLaunchSettingsEdit('{ "profiles": "none" }', editOf('p', fields()))).toThrow(LaunchSettingsUnreadableError);
    });

    it('refuses a file with a profile that is not an object instead of deleting it', () => {
        const original = '{ "profiles": { "p": { "commandName": "Project" }, "q": "text" } }';
        expect(() => applyLaunchSettingsEdit(original, editOf('p', fields()))).toThrow(LaunchSettingsUnreadableError);
    });

    it('adds the profiles object to a file that has none', () => {
        const result = parseOut(applyLaunchSettingsEdit('{ "$schema": "x" }', editOf('p', fields())));
        expect(result.profiles.p).toEqual({ commandName: 'Project' });
    });
});
