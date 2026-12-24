import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => ({ window: {} }), { virtual: true });
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));

import { ConvertHost, convertToCentralPackageManagement } from '../../../../services/nuget/convertToCentralCommand';
import { collectConversionInput, writeConversion } from '../../../../services/nuget/convertToCentralFiles';

const csproj = (references: string) => `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
${references}
  </ItemGroup>
</Project>
`;

describe('Convert to Central Package Management (the command)', () => {
    let root: string;
    let host: jest.Mocked<ConvertHost>;
    const write = (relative: string, text: string) => {
        const file = path.join(root, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
        return file;
    };
    const read = (file: string) => fs.readFileSync(file, 'utf8');
    let a: string;
    let b: string;
    let sln: string;

    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'convert-cpm-')));
        sln = write('repo/App.slnx', '<Solution />');
        a = write('repo/src/A/A.csproj', csproj('    <PackageReference Include="Serilog" Version="3.0.0" />'));
        b = write('repo/src/B/B.csproj', csproj('    <PackageReference Include="Serilog" Version="3.1.1" PrivateAssets="all" />'));
        host = {
            ask: vi.fn(),
            refuse: vi.fn().mockResolvedValue(undefined),
            addSolutionItem: vi.fn().mockResolvedValue(undefined),
            restore: vi.fn().mockResolvedValue({ success: true, message: 'restored' }),
            reevaluate: vi.fn().mockResolvedValue(undefined),
            report: vi.fn().mockResolvedValue(undefined),
        };
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
    const props = () => path.join(root, 'repo', 'Directory.Packages.props');

    it('asks about the differing versions, previews, writes, restores and reports', async () => {
        host.ask.mockResolvedValueOnce('Keep Them as VersionOverride').mockResolvedValueOnce('Convert');
        expect(await convertToCentralPackageManagement(sln, [a, b], host)).toBe('converted');
        expect(host.ask.mock.calls[0][0]).toMatch(/1 package has different versions/);
        expect(host.ask.mock.calls[0][1]).toContain('Serilog: 3.0.0, 3.1.1');
        expect(host.ask.mock.calls[1][1]).toContain('Directory.Packages.props');
        expect(read(props())).toContain('<PackageVersion Include="Serilog" Version="3.1.1" />');
        expect(read(a)).toContain('<PackageReference Include="Serilog" VersionOverride="3.0.0" />');
        expect(read(b)).toContain('<PackageReference Include="Serilog" PrivateAssets="all" />');
        expect(host.addSolutionItem).toHaveBeenCalledWith(props());
        expect(host.restore).toHaveBeenCalledWith(sln);
        expect(host.reevaluate).toHaveBeenCalledWith([a, b]);
        expect(host.report).toHaveBeenCalledWith(true, expect.stringMatching(/restored/), props());
    });

    it('reports a failed restore after writing', async () => {
        host.ask.mockResolvedValueOnce('Use the Highest Version').mockResolvedValueOnce('Convert');
        host.restore.mockResolvedValue({ success: false, message: 'NU1101: Unable to find package' });
        expect(await convertToCentralPackageManagement(sln, [a, b], host)).toBe('converted');
        expect(read(a)).toContain('<PackageReference Include="Serilog" />');
        expect(host.report).toHaveBeenCalledWith(false, expect.stringContaining('NU1101'), props());
    });

    it('Cancel in the preview writes nothing', async () => {
        host.ask.mockResolvedValueOnce('Use the Highest Version').mockResolvedValueOnce(undefined);
        const before = read(a);
        expect(await convertToCentralPackageManagement(sln, [a, b], host)).toBe('cancelled');
        expect(fs.existsSync(props())).toBe(false);
        expect(read(a)).toBe(before);
        expect(host.restore).not.toHaveBeenCalled();
    });

    it('refuses when a Directory.Packages.props above the solution already reaches the projects', async () => {
        write('Directory.Packages.props', '<Project />');
        expect(await convertToCentralPackageManagement(sln, [a, b], host)).toBe('refused');
        expect(host.refuse).toHaveBeenCalledWith(expect.stringContaining(path.join(root, 'Directory.Packages.props')));
        expect(host.ask).not.toHaveBeenCalled();
    });

    it('collects the Directory.Build.props the projects import, with the projects it reaches', () => {
        const build = write('repo/Directory.Build.props', '<Project>\n  <ItemGroup>\n    <PackageReference Include="StyleCop.Analyzers" Version="1.1.118" />\n  </ItemGroup>\n</Project>\n');
        const input = collectConversionInput(sln, [a, b, path.join(root, 'repo/src/Gone/Gone.csproj')]);
        expect(input.files.map(file => [file.path, file.kind])).toEqual([[a, 'project'], [b, 'project'], [build, 'build']]);
        expect(input.files[2].reaches).toEqual([a, b]);
        expect(input.existingProps).toEqual([]);
    });

    it('writes all or nothing: a file that cannot be written puts the others back and removes the new props file', async () => {
        const blocked = path.join(root, 'repo', 'blocked');
        fs.mkdirSync(blocked);
        const before = read(a);
        await expect(writeConversion({
            propsPath: props(), propsContent: '<Project />', edits: [{ path: a, content: 'changed' }, { path: blocked, content: 'x' }],
            packageVersions: [], raised: [], overrides: [], optOuts: [], unchanged: [],
        })).rejects.toThrow();
        expect(read(a)).toBe(before);
        expect(fs.existsSync(props())).toBe(false);
    });

    it('writes a project file MSBuild holds open for a moment (Windows: EBUSY) once it is free, instead of undoing the conversion', async () => {
        const realWrite = fs.promises.writeFile;
        let busy = 1;
        const spy = vi.spyOn(fs.promises, 'writeFile').mockImplementation(async (file, ...rest) => {
            if (file === a && busy-- > 0) {
                throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
            }
            return realWrite(file, ...rest);
        });
        try {
            await writeConversion({
                propsPath: props(), propsContent: '<Project />', edits: [{ path: a, content: 'changed' }],
                packageVersions: [], raised: [], overrides: [], optOuts: [], unchanged: [],
            });
        } finally {
            spy.mockRestore();
        }
        expect(read(a)).toBe('changed');
        expect(read(props())).toBe('<Project />');
    });
});
