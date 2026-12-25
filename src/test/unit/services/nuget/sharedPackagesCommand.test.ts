import { afterEach, beforeEach, describe, expect, test, vi, type Mocked } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => ({ window: {} }), { virtual: true });
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));

import { SharedHost, moveSharedPackages } from '../../../../services/nuget/sharedPackagesCommand';
import { SharedCandidate } from '../../../../services/nuget/sharedPackages';
import { collectSharedInput } from '../../../../services/nuget/sharedPackagesFiles';
import { ProjectPackages } from '../../../../services/nuget/centralPackages';

/** Move Shared Packages to Directory.Build.props... (#178): the steps, on a copy of the fixture */

const fixture = path.resolve(__dirname, '../../../../__fixtures__/central-packages/shared');
const PROJECTS = ['src/App/App.csproj', 'src/Lib/Lib.csproj', 'tests/App.Tests/App.Tests.csproj', 'tests/Lib.Tests/Lib.Tests.csproj', 'tests/Other.Tests/Other.Tests.csproj'];

describe('Move Shared Packages to Directory.Build.props (the command)', () => {
    let root: string;
    let host: Mocked<SharedHost>;
    const file = (relative: string) => path.join(root, ...relative.split('/'));
    const read = (relative: string) => fs.readFileSync(file(relative), 'utf8');
    const input = () => collectSharedInput(root, PROJECTS.map(relative => ({
        path: file(relative),
        packages: {
            projectPath: file(relative), centrallyManaged: false, overridesEnabled: true, multiTargeted: false, references: [], centralVersions: new Map(), globals: [],
            buildPropsPath: file('Directory.Build.props'),
        } as ProjectPackages,
    })));
    const snapshot = () => PROJECTS.map(read).join('\n');

    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shared-packages-')));
        fs.cpSync(fixture, root, { recursive: true });
        host = {
            // What the quick pick has picked at first: the packages every project of their folder has
            pick: vi.fn().mockImplementation(async (candidates: readonly SharedCandidate[]) => candidates.filter(candidate => candidate.gainers.length === 0)),
            ask: vi.fn().mockResolvedValue('Move'),
            refuse: vi.fn().mockResolvedValue(undefined),
            addSolutionItem: vi.fn().mockResolvedValue(undefined),
            restore: vi.fn().mockResolvedValue({ success: true, message: '' }),
            reevaluate: vi.fn().mockResolvedValue(undefined),
            report: vi.fn().mockResolvedValue(undefined),
        };
    });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    test('Move: the props file, the project files, a restore and the report', async () => {
        expect(await moveSharedPackages(file('Shared.slnx'), input(), host)).toBe('moved');
        expect(host.pick.mock.calls[0][0].map(candidate => candidate.id)).toEqual(['Newtonsoft.Json', 'StyleCop.Analyzers', 'coverlet.collector', 'Microsoft.NET.Test.Sdk']);
        expect(read('src/Directory.Build.props')).toMatch(/<Import Project="\$\(\[MSBuild\]::GetPathOfFileAbove\('Directory\.Build\.props'[\s\S]*<PackageReference Include="Newtonsoft\.Json" Version="13\.0\.3" \/>/);
        expect(read('src/App/App.csproj')).not.toContain('PackageReference');
        expect(read('tests/App.Tests/App.Tests.csproj')).toContain('coverlet.collector');
        expect(fs.existsSync(file('tests/Directory.Build.props'))).toBe(false);
        // Not next to the solution: not a solution item
        expect(host.addSolutionItem).not.toHaveBeenCalled();
        expect(host.restore).toHaveBeenCalledWith(file('Shared.slnx'));
        expect(host.reevaluate).toHaveBeenCalledWith(PROJECTS.map(file));
        expect(host.report).toHaveBeenCalledWith(true, 'Moved 2 packages to Directory.Build.props. The solution restored.', file('src/Directory.Build.props'));
    });

    test('Cancel in the quick pick or in the preview writes nothing', async () => {
        const before = snapshot();
        host.pick.mockResolvedValueOnce(undefined);
        expect(await moveSharedPackages(file('Shared.slnx'), input(), host)).toBe('cancelled');
        host.ask.mockResolvedValueOnce(undefined);
        expect(await moveSharedPackages(file('Shared.slnx'), input(), host)).toBe('cancelled');
        expect(snapshot()).toBe(before);
        expect(fs.existsSync(file('src/Directory.Build.props'))).toBe(false);
        expect(host.restore).not.toHaveBeenCalled();
    });

    test('nothing to move: the refusal, nothing asked', async () => {
        fs.writeFileSync(file('src/Lib/Lib.csproj'), '<Project Sdk="Microsoft.NET.Sdk" />');
        fs.writeFileSync(file('tests/Lib.Tests/Lib.Tests.csproj'), '<Project Sdk="Microsoft.NET.Sdk" />');
        expect(await moveSharedPackages(file('Shared.slnx'), input(), host)).toBe('refused');
        expect(host.refuse).toHaveBeenCalledWith(expect.stringMatching(/No package is referenced the same way/));
        expect(host.pick).not.toHaveBeenCalled();
    });

    test('a file that cannot be written: the others get their old content back, the new props file goes', async () => {
        const before = snapshot();
        const lib = file('src/Lib/Lib.csproj');
        fs.chmodSync(lib, 0o444);
        try {
            if (process.platform !== 'win32' && process.getuid?.() === 0) {
                return; // root writes read-only files
            }
            expect(await moveSharedPackages(file('Shared.slnx'), input(), host)).toBe('failed');
        } finally {
            fs.chmodSync(lib, 0o644);
        }
        expect(snapshot()).toBe(before);
        expect(fs.existsSync(file('src/Directory.Build.props'))).toBe(false);
        expect(host.report).toHaveBeenCalledWith(false, expect.stringMatching(/^Could not move the packages to Directory\.Build\.props: /), file('src/Directory.Build.props'));
    });

    test('a failed restore is reported with its message', async () => {
        host.restore.mockResolvedValueOnce({ success: false, message: 'NU1101' });
        host.pick.mockImplementationOnce(async (candidates: readonly SharedCandidate[]) => candidates.filter(candidate => candidate.id === 'coverlet.collector'));
        expect(await moveSharedPackages(file('Shared.slnx'), input(), host)).toBe('moved');
        expect(read('tests/Directory.Build.props')).toContain('<PackageReference Include="coverlet.collector" Version="6.0.4" />');
        expect(host.report).toHaveBeenCalledWith(false, 'Moved 1 package to Directory.Build.props, but the restore failed: NU1101', file('tests/Directory.Build.props'));
    });

    test('a new file next to the solution becomes a solution item', async () => {
        fs.rmSync(file('Directory.Build.props'));
        // Every project has it: the folder they share is the solution's
        for (const relative of PROJECTS) {
            fs.writeFileSync(file(relative), '<Project Sdk="Microsoft.NET.Sdk">\n  <ItemGroup>\n    <PackageReference Include="Meziantou.Analyzer" Version="2.0.0" />\n  </ItemGroup>\n</Project>\n');
        }
        const shared = input();
        expect(await moveSharedPackages(file('Shared.slnx'), { ...shared, projects: shared.projects.map(project => ({ ...project, packages: { ...project.packages!, buildPropsPath: undefined } })) }, host)).toBe('moved');
        expect(read('Directory.Build.props')).not.toContain('Import');
        expect(host.addSolutionItem).toHaveBeenCalledWith(file('Directory.Build.props'));
    });
});
