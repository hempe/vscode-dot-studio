import { buildOptionArgs } from './buildOptions';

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
