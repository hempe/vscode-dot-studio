// Ported from jomblebee/csharp-solution-explorer (MIT, Copyright (c) 2026 jomblebee): src/solutionExplorer/parsers/launchSettingsReader.ts
/**
 * Reads a project's `Properties/launchSettings.json` — the same launch profiles Visual Studio shows
 * in its run dropdown, and the file `dotnet run --launch-profile` reads. Parsing is pure JSON (no
 * MSBuild, no vscode dependency) so it stays unit-testable.
 *
 * The text is read with `parseJsonc`, so comments, trailing commas and a BOM are accepted as VS Code
 * and Visual Studio accept them.
 */

import { parseJsonc } from '../core/jsonc';

export interface LaunchProfile {
    name: string;
    /** As authored: `Project`, `IISExpress`, `Executable`, … See `isRunnableProfile`. */
    commandName: string;
    executablePath?: string;
    commandLineArgs?: string;
    workingDirectory?: string;
    applicationUrl?: string;
    launchUrl?: string;
    launchBrowser: boolean;
    dotnetRunMessages: boolean;
    environmentVariables: Record<string, string>;
}

export interface ParsedLaunchSettings {
    /** Profiles in the order they are authored; empty when the file is missing or malformed. */
    profiles: LaunchProfile[];
}

interface RawProfile {
    commandName?: unknown;
    executablePath?: unknown;
    commandLineArgs?: unknown;
    workingDirectory?: unknown;
    applicationUrl?: unknown;
    launchUrl?: unknown;
    launchBrowser?: unknown;
    dotnetRunMessages?: unknown;
    environmentVariables?: unknown;
}

const EMPTY: ParsedLaunchSettings = { profiles: [] };

function asString(value: unknown): string | undefined {
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
    return typeof value === 'boolean' ? value : fallback;
}

/** Keeps string, number and boolean entries (as text); VS only ever writes strings, but hand-edited files vary. */
function parseEnvironmentVariables(value: unknown): Record<string, string> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {};
    }
    const result: Record<string, string> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
        if (typeof raw === 'string') {
            result[key] = raw;
        } else if (typeof raw === 'number' || typeof raw === 'boolean') {
            result[key] = String(raw);
        }
    }
    return result;
}

/**
 * Parses a `launchSettings.json`. Never throws: malformed JSON, a missing `profiles` object, or a
 * profile that is not an object all degrade to "no profiles", which callers treat as "run plainly".
 */
export function parseLaunchSettings(jsonText: string): ParsedLaunchSettings {
    return readLaunchSettings(jsonText).settings;
}

/** Like `parseLaunchSettings`, and says why there are no profiles when the file is malformed or has none */
export function readLaunchSettings(jsonText: string): { settings: ParsedLaunchSettings; problem?: string } {
    // `dotnet new` writes this file with a UTF-8 BOM; `parseJsonc` strips it
    const { value, errors } = parseJsonc(jsonText);
    if (errors.length > 0) {
        return { settings: EMPTY, problem: errors.join(', ') };
    }
    const data = value as { profiles?: unknown } | undefined;

    const rawProfiles = data?.profiles;
    if (!rawProfiles || typeof rawProfiles !== 'object' || Array.isArray(rawProfiles)) {
        return { settings: EMPTY, problem: 'no profiles' };
    }

    const profiles: LaunchProfile[] = [];
    for (const [name, raw] of Object.entries(rawProfiles as Record<string, unknown>)) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            continue;
        }
        profiles.push(readProfile(name, raw as Record<string, unknown>));
    }

    return { settings: { profiles } };
}

/** One profile object of the file as the reader models it (non-string text fields and wrong-typed flags dropped) */
export function readProfile(name: string, raw: Record<string, unknown>): LaunchProfile {
    const profile = raw as RawProfile;
    return {
        name,
        commandName: asString(profile.commandName) ?? '',
        executablePath: asString(profile.executablePath),
        commandLineArgs: asString(profile.commandLineArgs),
        workingDirectory: asString(profile.workingDirectory),
        applicationUrl: asString(profile.applicationUrl),
        launchUrl: asString(profile.launchUrl),
        // `dotnet run` prints its "Building..." messages unless a profile opts out, and only opens a
        // browser when a profile opts in — so the two defaults differ.
        launchBrowser: asBoolean(profile.launchBrowser, false),
        dotnetRunMessages: asBoolean(profile.dotnetRunMessages, true),
        environmentVariables: parseEnvironmentVariables(profile.environmentVariables),
    };
}

/**
 * Whether `dotnet run --launch-profile` can drive this profile. Only `Project` starts the project
 * itself; `IISExpress` needs Windows-only tooling and `Executable`/`Docker` launch something else
 * entirely, so they are surfaced in the UI but not offered as a run target.
 */
export function isRunnableProfile(profile: LaunchProfile): boolean {
    return profile.commandName.toLowerCase() === 'project';
}

/** An `Executable` profile (any case) that names its program: F5 starts that program, as Visual Studio does */
export function isExecutableProfile(profile: LaunchProfile): boolean {
    return profile.commandName.toLowerCase() === 'executable' && !!profile.executablePath;
}

/** The first runnable profile — the same choice the `dotnet` CLI makes when none is named. */
export function getDefaultProfile(settings: ParsedLaunchSettings): LaunchProfile | undefined {
    return settings.profiles.find(isRunnableProfile);
}

/** Case-insensitive lookup; undefined when the name is gone (a persisted selection went stale). */
export function findProfile(settings: ParsedLaunchSettings, name: string): LaunchProfile | undefined {
    const wanted = name.toLowerCase();
    return settings.profiles.find((p) => p.name.toLowerCase() === wanted);
}
