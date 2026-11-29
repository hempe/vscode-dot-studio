// Ported from jomblebee/csharp-solution-explorer (MIT, Copyright (c) 2026 jomblebee): test/solutionExplorer/parsers/launchSettingsReader.test.ts
import { findProfile, getDefaultProfile, isRunnableProfile, parseLaunchSettings } from './launchSettingsRead';

const settings = (profiles: Record<string, unknown>) => JSON.stringify({ profiles });

const project = (overrides: Record<string, unknown> = {}) => ({ commandName: 'Project', ...overrides });

/** Parses a single-profile file and returns that profile. */
const oneProfile = (raw: Record<string, unknown>) => {
    const parsed = parseLaunchSettings(settings({ Web: raw }));
    expect(parsed.profiles.length).toBe(1);
    return parsed.profiles[0];
};

describe('parseLaunchSettings', () => {
    it('returns no profiles for invalid JSON', () => {
        expect(parseLaunchSettings('{ not json')).toEqual({ profiles: [] });
    });

    it('returns no profiles when the profiles key is missing', () => {
        expect(parseLaunchSettings('{}')).toEqual({ profiles: [] });
    });

    it('returns no profiles when profiles is not an object', () => {
        expect(parseLaunchSettings(JSON.stringify({ profiles: [] }))).toEqual({ profiles: [] });
    });

    it('tolerates the UTF-8 BOM that dotnet new writes', () => {
        const parsed = parseLaunchSettings(`﻿${settings({ http: project() })}`);

        expect(parsed.profiles.map((p) => p.name)).toEqual(['http']);
    });

    it('reads a file with comments and a trailing comma', () => {
        const parsed = parseLaunchSettings('{\n  // ours\n  "profiles": { "App": { "commandName": "Project", }, },\n}\n');
        expect(parsed.profiles.map((p) => p.name)).toEqual(['App']);
    });

    it('preserves the authored profile order', () => {
        const parsed = parseLaunchSettings(
            settings({ http: project(), https: project(), 'IIS Express': { commandName: 'IISExpress' } }),
        );

        expect(parsed.profiles.map((p) => p.name)).toEqual(['http', 'https', 'IIS Express']);
    });

    it('reads the profile fields', () => {
        const profile = oneProfile(
            project({
                commandLineArgs: '--verbose',
                workingDirectory: 'bin',
                applicationUrl: 'https://localhost:7123',
                launchUrl: 'swagger',
                executablePath: '/usr/bin/app',
            }),
        );

        expect(profile.commandName).toBe('Project');
        expect(profile.commandLineArgs).toBe('--verbose');
        expect(profile.workingDirectory).toBe('bin');
        expect(profile.applicationUrl).toBe('https://localhost:7123');
        expect(profile.launchUrl).toBe('swagger');
        expect(profile.executablePath).toBe('/usr/bin/app');
    });

    it('defaults launchBrowser to false and dotnetRunMessages to true', () => {
        const profile = oneProfile(project());

        expect(profile.launchBrowser).toBe(false);
        expect(profile.dotnetRunMessages).toBe(true);
    });

    it('keeps authored launchBrowser and dotnetRunMessages values', () => {
        const profile = oneProfile(project({ launchBrowser: true, dotnetRunMessages: false }));

        expect(profile.launchBrowser).toBe(true);
        expect(profile.dotnetRunMessages).toBe(false);
    });

    it('keeps string, number and boolean environment variable values as text', () => {
        const profile = oneProfile(
            project({ environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development', PORT: 5000, DEBUG: true, FLAG: null, NESTED: { a: 1 } } }),
        );

        expect(profile.environmentVariables).toEqual({ ASPNETCORE_ENVIRONMENT: 'Development', PORT: '5000', DEBUG: 'true' });
    });

    it('treats a missing commandName as empty rather than failing', () => {
        const profile = oneProfile({ applicationUrl: 'http://localhost:5000' });

        expect(profile.commandName).toBe('');
        expect(profile.environmentVariables).toEqual({});
    });

    it('skips profiles that are not objects', () => {
        const parsed = parseLaunchSettings(settings({ broken: 'nope', http: project() }));

        expect(parsed.profiles.map((p) => p.name)).toEqual(['http']);
    });
});

describe('isRunnableProfile', () => {
    it('accepts a Project profile regardless of casing', () => {
        expect(isRunnableProfile(oneProfile(project()))).toBe(true);
        expect(isRunnableProfile(oneProfile({ commandName: 'project' }))).toBe(true);
    });

    it('rejects IISExpress and Executable profiles', () => {
        expect(isRunnableProfile(oneProfile({ commandName: 'IISExpress' }))).toBe(false);
        expect(isRunnableProfile(oneProfile({ commandName: 'Executable' }))).toBe(false);
    });
});

describe('getDefaultProfile', () => {
    it('returns the first runnable profile, skipping a leading IISExpress entry', () => {
        const parsed = parseLaunchSettings(
            settings({ 'IIS Express': { commandName: 'IISExpress' }, http: project(), https: project() }),
        );

        expect(getDefaultProfile(parsed)?.name).toBe('http');
    });

    it('returns undefined when no profile is runnable', () => {
        const parsed = parseLaunchSettings(settings({ 'IIS Express': { commandName: 'IISExpress' } }));

        expect(getDefaultProfile(parsed)).toBe(undefined);
    });

    it('returns undefined for empty settings', () => {
        expect(getDefaultProfile({ profiles: [] })).toBe(undefined);
    });
});

describe('findProfile', () => {
    it('matches a profile name case-insensitively', () => {
        const parsed = parseLaunchSettings(settings({ Https: project() }));

        expect(findProfile(parsed, 'https')?.name).toBe('Https');
    });

    it('returns undefined for a name that no longer exists', () => {
        const parsed = parseLaunchSettings(settings({ http: project() }));

        expect(findProfile(parsed, 'https')).toBe(undefined);
    });
});

