import {
    assetsPackages, chooseCoverageCollector, codeCoverageVersionFor, solutionRunSettingsFile, testingPlatformCoverageArgs, vstestCoverageArgs, vstestFilter,
} from '../../../../../services/testing/codeCoverage/coverageCollector';

/** project.assets.json of a multi-targeted xUnit v3 project (VSTest) with coverlet.collector, shortened */
const assets = JSON.stringify({
    version: 3,
    targets: {
        'net10.0': { 'coverlet.collector/6.0.4': { type: 'package' }, 'Microsoft.Testing.Platform/1.9.1': { type: 'package' }, 'Calc/1.0.0': { type: 'project' } },
        'net8.0': { 'coverlet.collector/6.0.4': { type: 'package' }, 'Microsoft.Testing.Platform/1.9.1': { type: 'package' }, 'Calc/1.0.0': { type: 'project' } },
    },
    libraries: {
        'coverlet.collector/6.0.4': { type: 'package' },
        'Microsoft.Testing.Platform/1.9.1': { type: 'package' },
        'Calc/1.0.0': { type: 'project' },
    },
    project: {
        frameworks: {
            'net8.0': { targetAlias: 'net8.0', dependencies: { 'coverlet.collector': {}, 'xunit.v3': {} } },
            'net10.0': { targetAlias: 'net10.0', dependencies: { 'coverlet.collector': {}, 'xunit.v3': {} } },
        },
    },
});

const packages = (versions: Record<string, string>, direct: string[] = Object.keys(versions)) => ({
    versions: new Map(Object.entries(versions).map(([id, version]) => [id.toLowerCase(), version])),
    direct: new Set(direct.map(id => id.toLowerCase())),
});

describe('assetsPackages', () => {
    it('reads the packages of the framework (ids in lower case) and which the project references itself', () => {
        const read = assetsPackages(assets, 'net8.0')!;
        expect(Object.fromEntries(read.versions)).toEqual({ 'coverlet.collector': '6.0.4', 'microsoft.testing.platform': '1.9.1' });
        expect([...read.direct].sort()).toEqual(['coverlet.collector', 'xunit.v3']);
    });

    it('takes all libraries for a project with one framework, nothing from a broken file', () => {
        expect(Object.fromEntries(assetsPackages(assets)!.versions)).toEqual({ 'coverlet.collector': '6.0.4', 'microsoft.testing.platform': '1.9.1' });
        expect(assetsPackages('not json')).toBeUndefined();
    });
});

describe('chooseCoverageCollector', () => {
    it('VSTest: coverlet.collector when referenced, else Microsoft\'s collector that comes with the test SDK', () => {
        expect(chooseCoverageCollector(false, packages({ 'coverlet.collector': '6.0.4', 'Microsoft.CodeCoverage': '18.0.1' }))).toBe('coverlet.collector');
        expect(chooseCoverageCollector(false, packages({ 'Microsoft.CodeCoverage': '18.0.1' }))).toBe('vstest');
        expect(chooseCoverageCollector(false, undefined)).toBe('vstest');
    });

    it('Microsoft.Testing.Platform: Microsoft.Testing.Extensions.CodeCoverage or coverlet.MTP, the one the project references itself first', () => {
        expect(chooseCoverageCollector(true, packages({ 'Microsoft.Testing.Extensions.CodeCoverage': '18.12.0' }))).toBe('codecoverage');
        expect(chooseCoverageCollector(true, packages({ 'coverlet.MTP': '10.1.1' }))).toBe('coverlet.mtp');
        // MSTest brings Microsoft's collector along; coverlet.MTP added by hand wins
        expect(chooseCoverageCollector(true, packages({ 'Microsoft.Testing.Extensions.CodeCoverage': '18.12.0', 'coverlet.MTP': '10.1.1' }, ['MSTest', 'coverlet.MTP']))).toBe('coverlet.mtp');
        expect(chooseCoverageCollector(true, packages({ 'Microsoft.Testing.Extensions.CodeCoverage': '18.12.0', 'coverlet.MTP': '10.1.1' }, []))).toBe('codecoverage');
    });

    it('xUnit v3 with coverlet.collector and the VSTest SDK (a team\'s script runs it with dotnet test): coverlet.collector through VSTest', () => {
        expect(chooseCoverageCollector(true, packages({ 'coverlet.collector': '6.0.4', 'Microsoft.NET.Test.Sdk': '18.0.1', 'xunit.v3': '3.2.2' }))).toBe('coverlet.collector');
        // Microsoft's MTP collector referenced as well: the platform's own
        expect(chooseCoverageCollector(true, packages({ 'coverlet.collector': '6.0.4', 'Microsoft.NET.Test.Sdk': '18.0.1', 'Microsoft.Testing.Extensions.CodeCoverage': '18.12.0' }, ['coverlet.collector', 'Microsoft.Testing.Extensions.CodeCoverage']))).toBe('codecoverage');
    });

    it('Microsoft.Testing.Platform without either: none (coverlet.collector is a VSTest collector)', () => {
        expect(chooseCoverageCollector(true, packages({ 'coverlet.collector': '6.0.4' }))).toBe('none');
        expect(chooseCoverageCollector(true, undefined)).toBe('none');
    });
});

describe('vstestCoverageArgs', () => {
    const base = { projectPath: '/repo/Calc.Tests/Calc.Tests.csproj', configuration: 'Debug', resultsDirectory: '/tmp/cov/1', trxFileName: 'results.trx' };

    it('coverlet.collector: dotnet test of the built project with XPlat Code Coverage, the run settings, a TRX file', () => {
        expect(vstestCoverageArgs({ ...base, targetFramework: 'net8.0', collector: 'coverlet.collector', settingsFile: '/repo/.runsettings' })).toEqual([
            'test', '/repo/Calc.Tests/Calc.Tests.csproj', '--no-build', '--configuration', 'Debug', '--framework', 'net8.0',
            '--collect', 'XPlat Code Coverage', '--settings', '/repo/.runsettings',
            '--results-directory', '/tmp/cov/1', '--logger', 'trx;LogFileName=results.trx', '--nologo',
        ]);
    });

    it('Microsoft\'s collector in Cobertura format, a filter for a selection', () => {
        expect(vstestCoverageArgs({ ...base, collector: 'vstest', filter: 'FullyQualifiedName=A.B' })).toEqual([
            'test', '/repo/Calc.Tests/Calc.Tests.csproj', '--no-build', '--configuration', 'Debug',
            '--collect', 'Code Coverage;Format=Cobertura',
            '--results-directory', '/tmp/cov/1', '--logger', 'trx;LogFileName=results.trx', '--filter', 'FullyQualifiedName=A.B', '--nologo',
        ]);
    });

    it('the project\'s platform from the Configuration Manager (#148), none for Any CPU', () => {
        expect(vstestCoverageArgs({ ...base, configuration: 'Release', platform: 'x64', collector: 'vstest' }).slice(0, 6)).toEqual(
            ['test', '/repo/Calc.Tests/Calc.Tests.csproj', '--no-build', '--configuration', 'Release', '-property:Platform=x64']);
        expect(vstestCoverageArgs({ ...base, platform: 'Any CPU', collector: 'vstest' }).join(' ')).not.toContain('Platform');
    });
});

describe('testingPlatformCoverageArgs', () => {
    it('adds the collector\'s options in Cobertura format and the results folder to the test app\'s arguments', () => {
        expect(testingPlatformCoverageArgs('codecoverage', '/tmp/cov/2')).toEqual(['--coverage', '--coverage-output-format', 'cobertura', '--results-directory', '/tmp/cov/2']);
        expect(testingPlatformCoverageArgs('coverlet.mtp', '/tmp/cov/2')).toEqual(['--coverlet', '--coverlet-output-format', 'cobertura', '--results-directory', '/tmp/cov/2']);
    });
});

describe('vstestFilter', () => {
    it('one exact FullyQualifiedName per test, the filter\'s special characters escaped, each name once', () => {
        expect(vstestFilter(['Calc.Tests.CalculatorTests.Adds', 'Calc.Tests.Cases.Add(1,2)', 'Calc.Tests.CalculatorTests.Adds', 'A.B&C|D=E!F~G\\H']))
            .toBe('FullyQualifiedName=Calc.Tests.CalculatorTests.Adds|FullyQualifiedName=Calc.Tests.Cases.Add\\(1,2\\)|FullyQualifiedName=A.B\\&C\\|D\\=E\\!F\\~G\\\\H');
    });

    it('no filter without tests', () => {
        expect(vstestFilter([])).toBeUndefined();
    });
});

describe('codeCoverageVersionFor', () => {
    // From nuget.org's registration of Microsoft.Testing.Extensions.CodeCoverage (2026-12-11)
    const table: Record<string, string> = {
        '17.12.6': '[1.4.0, )', '17.14.2': '[1.6.2, )', '18.0.6': '[1.8.4, )', '18.1.0-preview.25412.3': '[2.0.0-preview.25411.5, )',
        '18.1.0': '[2.0.0, )', '18.4.1': '[2.0.2, )', '18.10.0': '[2.3.3, )', '18.11.2': '[2.4.0, )', '18.12.0': '[2.5.0, )',
    };
    const versions = Object.keys(table);
    const dependencies = Object.fromEntries(Object.entries(table).map(([version, range]) => [version, [{ id: 'Microsoft.Testing.Platform', range }, { id: 'Microsoft.Testing.Platform', range }]]));

    it('the newest stable version that needs the project\'s Microsoft.Testing.Platform major and no newer platform than the project has', () => {
        expect(codeCoverageVersionFor('1.9.1', versions, dependencies)).toBe('18.0.6');
        expect(codeCoverageVersionFor('1.7.0', versions, dependencies)).toBe('17.14.2');
        expect(codeCoverageVersionFor('2.5.1', versions, dependencies)).toBe('18.12.0');
        expect(codeCoverageVersionFor('2.4.0', versions, dependencies)).toBe('18.11.2');
        expect(codeCoverageVersionFor('2.0.0', versions, dependencies)).toBe('18.1.0');
    });

    it('none for a platform no version fits', () => {
        expect(codeCoverageVersionFor('3.0.0', versions, dependencies)).toBeUndefined();
        expect(codeCoverageVersionFor('1.3.0', versions, dependencies)).toBeUndefined();
    });
});

describe('solutionRunSettingsFile', () => {
    it('.runsettings next to the solution, else the only *.runsettings there', () => {
        expect(solutionRunSettingsFile(['/repo/a.runsettings', '/repo/.runsettings'])).toBe('/repo/.runsettings');
        expect(solutionRunSettingsFile(['/repo/Coverage.runsettings', '/repo/Coverage.slnx'])).toBe('/repo/Coverage.runsettings');
        expect(solutionRunSettingsFile(['/repo/a.runsettings', '/repo/b.runsettings'])).toBeUndefined();
        expect(solutionRunSettingsFile(['/repo/Coverage.slnx'])).toBeUndefined();
    });
});
