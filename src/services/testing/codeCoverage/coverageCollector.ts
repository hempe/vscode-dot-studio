import { platformProperty } from '../../build/configurationManager/configurationManager';
import * as path from 'path';
import { VersionUtils } from '../../shared/versionUtils';

/**
 * What collects the coverage of a test project, from what it references (nothing is added without asking):
 * - `coverlet.collector`: VSTest's data collector "XPlat Code Coverage" (`dotnet test --collect`)
 * - `vstest`: Microsoft's collector "Code Coverage", which comes with Microsoft.NET.Test.Sdk (VSTest projects without coverlet)
 * - `codecoverage`: Microsoft.Testing.Extensions.CodeCoverage (`--coverage`) of a Microsoft.Testing.Platform app
 * - `coverlet.mtp`: coverlet.MTP (`--coverlet`) of a Microsoft.Testing.Platform app
 * - `none`: a Microsoft.Testing.Platform app with neither
 */
export type CoverageCollector = 'coverlet.collector' | 'vstest' | 'codecoverage' | 'coverlet.mtp' | 'none';

export const CODE_COVERAGE_PACKAGE = 'Microsoft.Testing.Extensions.CodeCoverage';
const PLATFORM_PACKAGE = 'Microsoft.Testing.Platform';

/** The packages of a project from its `project.assets.json`: versions by lower-case id, and the ids it references itself */
export interface AssetsPackages {
    readonly versions: ReadonlyMap<string, string>;
    readonly direct: ReadonlySet<string>;
}

/** The packages a restore resolved for the framework (all frameworks' when it isn't given or not found); undefined when the file can't be read */
export function assetsPackages(assetsJson: string, targetFramework?: string): AssetsPackages | undefined {
    let assets: any;
    try {
        assets = JSON.parse(assetsJson);
    } catch {
        return undefined;
    }
    const targets = assets?.targets ?? {};
    const targetKey = targetFramework ? Object.keys(targets).find(key => key.toLowerCase() === targetFramework.toLowerCase()) : undefined;
    // Without a framework (or one not found): every framework's packages
    const libraries: Record<string, { type?: string }> = (targetKey ? targets[targetKey] : assets?.libraries ?? Object.assign({}, ...Object.values(targets))) ?? {};
    const versions = new Map<string, string>();
    for (const [key, library] of Object.entries(libraries)) {
        const slash = key.indexOf('/');
        if (slash > 0 && library?.type === 'package') {
            versions.set(key.slice(0, slash).toLowerCase(), key.slice(slash + 1));
        }
    }
    const frameworks: Record<string, { targetAlias?: string; dependencies?: Record<string, unknown> }> = assets?.project?.frameworks ?? {};
    const own = Object.entries(frameworks)
        .filter(([key, framework]) => !targetFramework || [key, framework.targetAlias].some(name => name?.toLowerCase() === targetFramework.toLowerCase()));
    const direct = new Set((own.length > 0 ? own : Object.entries(frameworks)).flatMap(([, framework]) => Object.keys(framework.dependencies ?? {}).map(id => id.toLowerCase())));
    return { versions, direct };
}

export function chooseCoverageCollector(testingPlatform: boolean, packages: AssetsPackages | undefined): CoverageCollector {
    const has = (id: string) => packages?.versions.has(id.toLowerCase()) ?? false;
    const own = (id: string) => packages?.direct.has(id.toLowerCase()) ?? false;
    if (!testingPlatform) {
        return has('coverlet.collector') ? 'coverlet.collector' : 'vstest';
    }
    // MSTest brings Microsoft's collector along: coverlet.MTP referenced by the project itself is the team's choice
    if (own('coverlet.MTP') && !own(CODE_COVERAGE_PACKAGE)) {
        return 'coverlet.mtp';
    }
    if (own(CODE_COVERAGE_PACKAGE)) {
        return 'codecoverage';
    }
    // xUnit v3 with xunit.runner.visualstudio and coverlet.collector: an app of the platform that `dotnet test` runs through VSTest,
    // as a team's coverage script does
    if (has('coverlet.collector') && has('Microsoft.NET.Test.Sdk')) {
        return 'coverlet.collector';
    }
    if (has(CODE_COVERAGE_PACKAGE)) {
        return 'codecoverage';
    }
    return has('coverlet.MTP') ? 'coverlet.mtp' : 'none';
}

/** The project's version of Microsoft.Testing.Platform, which Microsoft.Testing.Extensions.CodeCoverage has to match */
export function testingPlatformVersion(packages: AssetsPackages | undefined): string | undefined {
    return packages?.versions.get(PLATFORM_PACKAGE.toLowerCase());
}

export interface VsTestCoverageOptions {
    readonly projectPath: string;
    readonly configuration: string;
    /** The project's platform (the Configuration Manager's grid); none for Any CPU */
    readonly platform?: string;
    readonly targetFramework?: string;
    readonly collector: 'coverlet.collector' | 'vstest';
    readonly settingsFile?: string;
    readonly resultsDirectory: string;
    readonly trxFileName: string;
    readonly filter?: string;
}

/** `dotnet test` of a built VSTest project with coverage, as a team's coverage script runs it; the results also in a TRX file */
export function vstestCoverageArgs(options: VsTestCoverageOptions): string[] {
    return [
        'test', options.projectPath, '--no-build', '--configuration', options.configuration, ...platformProperty(options.platform),
        ...(options.targetFramework ? ['--framework', options.targetFramework] : []),
        '--collect', options.collector === 'coverlet.collector' ? 'XPlat Code Coverage' : 'Code Coverage;Format=Cobertura',
        ...(options.settingsFile ? ['--settings', options.settingsFile] : []),
        '--results-directory', options.resultsDirectory,
        '--logger', `trx;LogFileName=${options.trxFileName}`,
        ...(options.filter ? ['--filter', options.filter] : []),
        '--nologo',
    ];
}

/** The options a Microsoft.Testing.Platform app gets for coverage in Cobertura format, written to the results folder */
export function testingPlatformCoverageArgs(collector: 'codecoverage' | 'coverlet.mtp', resultsDirectory: string): string[] {
    return collector === 'codecoverage'
        ? ['--coverage', '--coverage-output-format', 'cobertura', '--results-directory', resultsDirectory]
        : ['--coverlet', '--coverlet-output-format', 'cobertura', '--results-directory', resultsDirectory];
}

/** VSTest's `--filter` for the tests (by their fully qualified names), its special characters escaped; undefined for none */
export function vstestFilter(fullyQualifiedNames: readonly string[]): string | undefined {
    const names = [...new Set(fullyQualifiedNames)];
    return names.length > 0 ? names.map(name => `FullyQualifiedName=${name.replace(/[\\()&|=!~]/g, character => `\\${character}`)}`).join('|') : undefined;
}

/** The lowest version a NuGet range allows (`[1.8.4, )` → 1.8.4) */
function rangeMinimum(range: string): string | undefined {
    const match = /^\s*[[(]?\s*([^,\s\])]+)/.exec(range);
    return match?.[1];
}

const major = (version: string) => Number(/^(\d+)/.exec(version)?.[1]);

/**
 * The version of Microsoft.Testing.Extensions.CodeCoverage to add to a project on `platformVersion` of Microsoft.Testing.Platform:
 * the newest stable one that depends on the same major version of the platform, at most the project's (a different major
 * crashes the test app; a higher minimum would raise the project's platform). Undefined when none fits.
 */
export function codeCoverageVersionFor(platformVersion: string, versions: readonly string[], dependencies: Readonly<Record<string, readonly { id: string; range: string }[]>>): string | undefined {
    const fits = (version: string) => {
        const key = Object.keys(dependencies).find(candidate => candidate.toLowerCase() === version.toLowerCase());
        const minimums = (key ? dependencies[key] : [])
            .filter(dependency => dependency.id.toLowerCase() === PLATFORM_PACKAGE.toLowerCase())
            .map(dependency => rangeMinimum(dependency.range))
            .filter((minimum): minimum is string => !!minimum);
        return minimums.length > 0 && minimums.every(minimum => major(minimum) === major(platformVersion) && VersionUtils.compare(minimum, platformVersion) >= 0);
    };
    return versions.filter(version => !VersionUtils.isPrerelease(version) && fits(version)).sort(VersionUtils.compare)[0];
}

/** The run settings file next to the solution: `.runsettings`, else the only `*.runsettings` there */
export function solutionRunSettingsFile(files: readonly string[]): string | undefined {
    const settings = files.filter(file => /\.runsettings$/i.test(file));
    return settings.find(file => path.basename(file).toLowerCase() === '.runsettings') ?? (settings.length === 1 ? settings[0] : undefined);
}
