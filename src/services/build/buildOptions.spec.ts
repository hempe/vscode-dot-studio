import { BACKGROUND_MSBUILD_ARGS, buildOptionArgs } from './buildOptions';
import { analyzerQueryArgs } from '../diagnostics/analyzers';

// Visual Studio's Tools > Options > Projects and Solutions > Build and Run: parallel project builds and MSBuild node reuse
describe('buildOptionArgs', () => {
    it('adds nothing by default: MSBuild builds on all cores and reuses its nodes', () => {
        expect(buildOptionArgs({ maxCpuCount: undefined, reuseNodes: true })).toEqual([]);
    });

    it('limits the parallel project builds', () => {
        expect(buildOptionArgs({ maxCpuCount: 2, reuseNodes: true })).toEqual(['-maxCpuCount:2']);
    });

    it('turns node reuse off (no MSBuild worker processes stay alive)', () => {
        expect(buildOptionArgs({ maxCpuCount: undefined, reuseNodes: false })).toEqual(['-nodeReuse:false']);
    });

    it('ignores a count below 1 or not a whole number', () => {
        expect(buildOptionArgs({ maxCpuCount: 0, reuseNodes: true })).toEqual([]);
        expect(buildOptionArgs({ maxCpuCount: 2.5, reuseNodes: true })).toEqual([]);
    });
});

// Background MSBuild runs (evaluations and design-time queries the user did not ask for) leave no worker nodes behind,
// like Visual Studio's design-time builds: measured on Shop.Core.Tests with three project references, the analyzer
// query (-target:ResolveProjectReferences) left 2 MSBuild worker nodes idling for 15 minutes; with -nodeReuse:false none
describe('background MSBuild runs', () => {
    it('turn node reuse off', () => {
        expect(BACKGROUND_MSBUILD_ARGS).toEqual(['-nodeReuse:false']);
    });

    it('the analyzer query passes it', () => {
        expect(analyzerQueryArgs('/repo/Web/Web.csproj', 'Debug', undefined, undefined)).toEqual(expect.arrayContaining(['-nodeReuse:false']));
    });

    it('every `dotnet msbuild` the extension starts by itself passes it', () => {
        const fs = require('fs');
        const path = require('path');
        const root = path.join(__dirname, '..');
        const sources = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry: any) =>
            entry.isDirectory() ? sources(path.join(dir, entry.name))
                : /\.ts$/.test(entry.name) && !/\.(spec|test)\.ts$/.test(entry.name) ? [path.join(dir, entry.name)] : []);
        const starting = sources(root).filter(file => /execFile(Async)?\(\s*'dotnet',\s*\[?\s*'msbuild'|\[\s*'msbuild',\s*projectPath/.test(fs.readFileSync(file, 'utf8')));
        expect(starting.length).toBeGreaterThanOrEqual(8);
        expect(starting.filter(file => !fs.readFileSync(file, 'utf8').includes('BACKGROUND_MSBUILD_ARGS')).map(file => path.relative(root, file))).toEqual([]);
    });
});
