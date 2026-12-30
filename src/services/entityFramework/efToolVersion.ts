import * as fs from 'fs';
import * as path from 'path';
import { t } from '../../core/i18n';
import { entityFrameworkInAssets } from '../../parsers/projectKind';
import type { ToolScope } from '../../types/dotnetTools';

/**
 * Which dotnet-ef the Entity Framework commands use: Microsoft Learn says to "always use the version of the tools package that
 * matches the major version of the runtime packages". An install takes the newest dotnet-ef of the project's EF Core major; an
 * installed one of another major gets a note once per workspace (and mismatch) with an update. No vscode here (it reads project.assets.json).
 */

/** The version of the project's Entity Framework Core: the highest `Microsoft.EntityFrameworkCore*` package version that is a number */
export function efCoreVersion(packages: readonly { id: string; version: string }[]): string | undefined {
    return packages
        .filter(p => /^Microsoft\.EntityFrameworkCore(\.|$)/i.test(p.id) && majorOf(p.version) !== undefined)
        .sort((a, b) => compareVersions(b.version, a.version))[0]?.version;
}

/**
 * The EF Core version of a project: what its own package references ask for (`references`: MSBuild's evaluation), else what its
 * last restore resolved (`obj/project.assets.json`): a project that gets EF Core through another package (#206)
 */
export function projectEfCoreVersion(project: string, references: readonly { id: string; version: string }[]): string | undefined {
    const direct = efCoreVersion(references);
    if (direct !== undefined) {
        return direct;
    }
    try {
        return entityFrameworkInAssets(fs.readFileSync(path.join(path.dirname(project), 'obj', 'project.assets.json'), 'utf8'))?.core;
    } catch {
        return undefined;
    }
}

/** The major version of a version, a range (`[9.0.5, )`) or a floating version (`10.*`) */
export function majorOf(version: string): number | undefined {
    const match = /^\s*[[(]?\s*(\d+)/.exec(version);
    return match ? Number(match[1]) : undefined;
}

const numbers = (version: string) => (/\d+(\.\d+)*/.exec(version)?.[0] ?? '').split('.').map(Number);

function compareVersions(a: string, b: string): number {
    const [x, y] = [numbers(a), numbers(b)];
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        if ((x[i] ?? 0) !== (y[i] ?? 0)) {
            return (x[i] ?? 0) - (y[i] ?? 0);
        }
    }
    // A release sorts after its prereleases; prereleases by their text
    const [preA, preB] = [a.split('-')[1], b.split('-')[1]];
    return preA === preB ? 0 : preA === undefined ? 1 : preB === undefined ? -1 : preA.localeCompare(preB, undefined, { numeric: true });
}

/** The newest dotnet-ef of a major: a stable one, a prerelease only when the major has none (a project on an EF Core preview) */
export function newestOfMajor(versions: readonly string[], major: number): string | undefined {
    const ofMajor = versions.filter(v => majorOf(v) === major).sort((a, b) => compareVersions(b, a));
    return ofMajor.find(v => !v.includes('-')) ?? ofMajor[0];
}

export interface EfToolDeps {
    /** The EF Core version of the project (MSBuild's evaluation, so Directory.Packages.props counts), or undefined */
    efCoreVersion(project: string): Promise<string | undefined>;
    /** The dotnet-ef the repository's manifest or the global tools have, as the CLI finds it from `cwd` */
    installed(cwd: string): Promise<{ version: string; scope: ToolScope } | undefined>;
    /** Whether `dotnet ef` runs in `cwd` */
    runs(cwd: string): Promise<boolean>;
    /** The versions of dotnet-ef on the package sources */
    versions(): Promise<string[]>;
    /** Restores the manifest's dotnet-ef, or asks `question` and installs `version` (undefined: the newest); whether it is there */
    install(cwd: string, question: string, version: string | undefined): Promise<boolean>;
    /** Whether the workspace was told about this mismatch (`9->10`) already */
    noted(key: string): boolean;
    markNoted(key: string): void;
    /** Shows the note; true when `button` was chosen */
    askUpdate(message: string, button: string): Promise<boolean>;
    /** Updates (or downgrades) dotnet-ef where it is installed; failures are reported there */
    update(cwd: string, scope: ToolScope, from: string, version: string): Promise<boolean>;
}

/** Whether `dotnet ef` can run in `cwd` for `project`: found, restored, or installed after asking */
export async function ensureEfTool(cwd: string, project: string, deps: EfToolDeps): Promise<boolean> {
    const efVersion = await deps.efCoreVersion(project).catch(() => undefined);
    const major = efVersion === undefined ? undefined : majorOf(efVersion);
    let toolVersion: Promise<string> | undefined;
    // The newest of the major on the feed; `10.*` when the feed cannot be read (the CLI resolves it)
    const versionToInstall = (m: number) => toolVersion ??= deps.versions().catch(() => [] as string[]).then(versions => newestOfMajor(versions, m) ?? `${m}.*`);

    if (major !== undefined) {
        const installed = await deps.installed(cwd).catch(() => undefined);
        const installedMajor = installed && majorOf(installed.version);
        const key = `${installedMajor}->${major}`;
        if (installed && installedMajor !== undefined && installedMajor !== major && !deps.noted(key)) {
            deps.markNoted(key);
            if (await deps.askUpdate(t('dotnet-ef {0} is installed; the project uses EF Core {1}.', installed.version, major), t('Update to {0}.x', major))) {
                await deps.update(cwd, installed.scope, installed.version, await versionToInstall(major));
            }
        }
    }

    if (await deps.runs(cwd)) {
        return true;
    }
    if (major === undefined) {
        return deps.install(cwd, t('Entity Framework commands need dotnet-ef. Install the latest dotnet-ef?'), undefined);
    }
    const version = await versionToInstall(major);
    return deps.install(cwd, t("Entity Framework commands need dotnet-ef. Install dotnet-ef {0} (matches the project's EF Core {1})?", version.replace(/\.\*$/, '.x'), major), version);
}
