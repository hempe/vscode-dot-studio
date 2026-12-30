// Where a project's build puts the assemblies of its project references (the identities type reuse needs)
const mockExecFile = vi.fn();
vi.mock('child_process', () => ({ execFile: (...args: any[]) => mockExecFile(...args) }));

import { beforeEach, describe, expect, it, vi } from "vitest";

import * as path from 'path';
import { parseProperties, projectOutputDir } from '../../../../services/serviceReferences/projectOutput';

const answer = (...stdouts: string[]) => {
    for (const stdout of stdouts) {
        mockExecFile.mockImplementationOnce((_file: string, _args: string[], _options: unknown, callback: (error: Error | null, result: { stdout: string; stderr: string }) => void) =>
            callback(null, { stdout, stderr: '' }));
    }
};
const json = (properties: Record<string, string>) => JSON.stringify({ Properties: properties });

describe('projectOutputDir', () => {
    beforeEach(() => { mockExecFile.mockReset(); });

    it('parseProperties reads MSBuild\'s JSON, after lines printed before it', () => {
        expect(parseProperties(`warning: x\n${json({ TargetDir: '/a/bin/Debug/net10.0/' })}`)).toEqual({ TargetDir: '/a/bin/Debug/net10.0/' });
        expect(parseProperties('not json')).toEqual({});
    });

    it('the TargetDir of a single-target project, without the trailing separator', async () => {
        answer(json({ TargetDir: '/src/App/bin/Debug/net10.0/', TargetFramework: 'net10.0', TargetFrameworks: '' }));
        await expect(projectOutputDir('/src/App/App.csproj')).resolves.toBe(path.resolve('/src/App/bin/Debug/net10.0'));
    });

    it('multi-targeting: asks again for the first target framework', async () => {
        answer(json({ TargetDir: '', TargetFramework: '', TargetFrameworks: 'net10.0;net8.0' }), json({ TargetDir: '/src/App/out/net10.0/' }));
        await expect(projectOutputDir('/src/App/App.csproj')).resolves.toBe(path.resolve('/src/App/out/net10.0'));
        expect(mockExecFile.mock.calls[1][1]).toContain('-property:TargetFramework=net10.0');
    });

    it('MSBuild failing: the SDK\'s default bin/Debug', async () => {
        mockExecFile.mockImplementationOnce((_f: string, _a: string[], _o: unknown, callback: (error: Error) => void) => callback(new Error('no sdk')));
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        await expect(projectOutputDir('/src/App/App.csproj')).resolves.toBe(path.join('/src/App', 'bin', 'Debug', ''));
    });
});
