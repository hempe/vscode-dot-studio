// Ported from jomblebee/csharp-solution-explorer (MIT, Copyright (c) 2026 jomblebee): test/solutionExplorer/launchProfiles/launchProfileEdits.test.ts
import {
    buildAddEdit,
    buildDeleteEdit,
    buildDuplicateEdit,
    buildFieldChange,
    nameExists,
    snapshot,
    toEditable,
} from './launchProfileEdits';
import {
    LaunchProfile,
    ParsedLaunchSettings,
} from '../../../parsers/launchSettingsRead';

/** A minimal, valid parsed profile with the given overrides. */
function profile(name: string, overrides: Partial<LaunchProfile> = {}): LaunchProfile {
    return {
        name,
        commandName: 'Project',
        launchBrowser: false,
        dotnetRunMessages: false,
        environmentVariables: {},
        ...overrides,
    };
}

function settings(...profiles: LaunchProfile[]): ParsedLaunchSettings {
    return { profiles };
}

describe('toEditable', () => {
    it('carries every editable field over', () => {
        const source = profile('http', {
            commandName: 'Executable',
            executablePath: '/usr/bin/dotnet',
            commandLineArgs: '--urls http://localhost:5000',
            workingDirectory: '$(ProjectDir)',
            applicationUrl: 'http://localhost:5000',
            launchUrl: 'swagger',
            launchBrowser: true,
            dotnetRunMessages: true,
            environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' },
        });

        expect(toEditable(source)).toEqual({
            commandName: 'Executable',
            executablePath: '/usr/bin/dotnet',
            commandLineArgs: '--urls http://localhost:5000',
            workingDirectory: '$(ProjectDir)',
            applicationUrl: 'http://localhost:5000',
            launchUrl: 'swagger',
            launchBrowser: true,
            dotnetRunMessages: true,
            environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' },
        });
    });

    it("copies the environment rather than aliasing the profile's own object", () => {
        // Every builder hands the result to a `mutate` callback, so a shared reference would edit the
        // profile the snapshot was taken from.
        const source = profile('http', { environmentVariables: { A: '1' } });
        const editable = toEditable(source);
        editable.environmentVariables.B = '2';

        expect(source.environmentVariables).toEqual({ A: '1' });
    });

    it('leaves optional fields undefined when the profile does not set them', () => {
        const editable = toEditable(profile('http'));

        expect(editable.executablePath).toBe(undefined);
        expect(editable.commandLineArgs).toBe(undefined);
        expect(editable.launchUrl).toBe(undefined);
    });
});

describe('snapshot', () => {
    it('keeps the authored order and includes every profile', () => {
        const parsed = settings(profile('http'), profile('https'), profile('IIS Express', { commandName: 'IISExpress' }));

        const { order, profiles } = snapshot(parsed);

        expect(order).toEqual(['http', 'https', 'IIS Express']);
        expect(Object.keys(profiles)).toEqual(['http', 'https', 'IIS Express']);
        expect(profiles['IIS Express'].commandName).toBe('IISExpress');
    });

    it('returns an empty snapshot for settings without profiles', () => {
        expect(snapshot(settings())).toEqual({ order: [], profiles: {} });
    });
});

describe('nameExists', () => {
    const parsed = settings(profile('http'), profile('https'));

    it('matches case-insensitively, like findProfile', () => {
        expect(nameExists(parsed, 'http')).toBe(true);
        expect(nameExists(parsed, 'HTTP')).toBe(true);
        expect(nameExists(parsed, 'grpc')).toBe(false);
    });

    it('lets a profile keep its own name on rename', () => {
        expect(nameExists(parsed, 'http', 'http')).toBe(false);
        expect(nameExists(parsed, 'HTTP', 'http')).toBe(false);
    });

    it('still reports a clash with a different profile while renaming', () => {
        expect(nameExists(parsed, 'https', 'http')).toBe(true);
    });
});

describe('buildAddEdit', () => {
    it('appends the new profile with the defaults a fresh one carries', () => {
        const parsed = settings(profile('http'));

        const edit = buildAddEdit(parsed, 'grpc', 'Project');

        expect(edit.order).toEqual(['http', 'grpc']);
        expect(edit.profiles.grpc).toEqual({
            commandName: 'Project',
            launchBrowser: false,
            dotnetRunMessages: false,
            environmentVariables: {},
        });
        expect(edit.renames).toBe(undefined);
    });

    it('carries the existing profiles through unchanged, so the writer round-trips them', () => {
        const parsed = settings(profile('http', { applicationUrl: 'http://localhost:5000' }));

        const edit = buildAddEdit(parsed, 'grpc', 'Executable');

        expect(edit.profiles.http.applicationUrl).toBe('http://localhost:5000');
        expect(edit.profiles.grpc.commandName).toBe('Executable');
    });
});

describe('buildDuplicateEdit', () => {
    it("appends a copy of the source's fields under the new name", () => {
        const source = profile('http', { applicationUrl: 'http://localhost:5000', launchBrowser: true });
        const parsed = settings(source, profile('https'));

        const edit = buildDuplicateEdit(parsed, source, 'http copy');

        expect(edit.order).toEqual(['http', 'https', 'http copy']);
        expect(edit.profiles['http copy'].applicationUrl).toBe('http://localhost:5000');
        expect(edit.profiles['http copy'].launchBrowser).toBe(true);
    });

    it("points the copy at the source via renames, so it inherits the source's unknown keys", () => {
        const source = profile('http');
        const edit = buildDuplicateEdit(settings(source), source, 'http copy');

        expect(edit.renames).toEqual({ 'http copy': 'http' });
    });
});

describe('buildDeleteEdit', () => {
    it('drops the profile from both the order and the field map', () => {
        const parsed = settings(profile('http'), profile('https'), profile('grpc'));

        const edit = buildDeleteEdit(parsed, 'https');

        expect(edit.order).toEqual(['http', 'grpc']);
        expect(Object.keys(edit.profiles)).toEqual(['http', 'grpc']);
        expect(edit.renames).toBe(undefined);
    });

    it('is a no-op for a name that is not there', () => {
        const parsed = settings(profile('http'));

        const edit = buildDeleteEdit(parsed, 'nope');

        expect(edit.order).toEqual(['http']);
        expect(Object.keys(edit.profiles)).toEqual(['http']);
    });
});

describe('buildFieldChange', () => {
    it('refuses to rename onto the name of another profile (case-insensitive)', () => {
        const parsed = settings(profile('http'), profile('https'));

        expect(() => buildFieldChange(parsed, 'http', () => undefined, 'HTTPS')).toThrow(/already exists/);
    });

    it('renames a profile to its own name in another case', () => {
        const edit = buildFieldChange(settings(profile('http')), 'http', () => undefined, 'HTTP');

        expect(edit).toEqual({ order: ['HTTP'], profiles: { HTTP: expect.any(Object) }, renames: { HTTP: 'http' } });
    });

    it('applies the mutation to the target profile only', () => {
        const parsed = settings(profile('http'), profile('https'));

        const edit = buildFieldChange(parsed, 'https', (f) => {
            f.launchUrl = 'swagger';
        });

        expect(edit.profiles.https.launchUrl).toBe('swagger');
        expect(edit.profiles.http.launchUrl).toBe(undefined);
        expect(edit.order).toEqual(['http', 'https']);
        expect(edit.renames).toBe(undefined);
    });

    it("renames in place, keeping the profile's position", () => {
        const parsed = settings(profile('http'), profile('https'), profile('grpc'));

        const edit = buildFieldChange(parsed, 'https', () => {}, 'secure');

        expect(edit.order).toEqual(['http', 'secure', 'grpc']);
        expect(edit.renames).toEqual({ secure: 'https' });
        expect(edit.profiles.https).toBe(undefined);
    });

    it('mutates and renames in the same edit', () => {
        const parsed = settings(profile('http'));

        const edit = buildFieldChange(
            parsed,
            'http',
            (f) => {
                f.environmentVariables.ASPNETCORE_ENVIRONMENT = 'Staging';
            },
            'web',
        );

        expect(edit.profiles.web.environmentVariables).toEqual({ ASPNETCORE_ENVIRONMENT: 'Staging' });
        expect(edit.renames).toEqual({ web: 'http' });
    });

    it('does not touch the parsed settings it was built from', () => {
        const source = profile('http', { environmentVariables: { A: '1' } });
        const parsed = settings(source);

        buildFieldChange(parsed, 'http', (f) => {
            f.environmentVariables.B = '2';
            f.launchUrl = 'swagger';
        });

        expect(source.environmentVariables).toEqual({ A: '1' });
        expect(source.launchUrl).toBe(undefined);
    });

    it('ignores a target name that no profile carries', () => {
        const parsed = settings(profile('http'));

        const edit = buildFieldChange(parsed, 'nope', (f) => {
            f.launchUrl = 'swagger';
        });

        expect(edit.profiles.http.launchUrl).toBe(undefined);
        expect(edit.order).toEqual(['http']);
    });
});
