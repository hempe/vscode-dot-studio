import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { insertFsharpItem, moveCompileItem } from '../../../../../services/project/items/fsharpOrder';

/** The F# compile order with the real compiler: the fixture builds, Move Down puts a file before the type it uses (FS0039), Move Up fixes it */
const withDotnet = spawnSync('dotnet', ['--version']).status === 0 ? test : test.skip;
const TIMEOUT = 300000;

describe('F# compile order, with dotnet build', () => {
    let root: string;
    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'fsharp-order-')));
        fs.cpSync(path.join(__dirname, '../../../../../__fixtures__/fsharp-order'), root, { recursive: true, filter: src => !/[\\/](bin|obj)$/.test(src) });
    });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    const projectDir = () => path.join(root, 'FsOrder');
    const projectPath = () => path.join(projectDir(), 'FsOrder.fsproj');
    const build = () => {
        const result = spawnSync('dotnet', ['build', projectPath(), '-nologo', '-nodeReuse:false', '-p:UseSharedCompilation=false', '-clp:NoSummary'], { encoding: 'utf8' });
        return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` };
    };
    const edit = (change: (content: string) => string | undefined) => {
        const changed = change(fs.readFileSync(projectPath(), 'utf8'));
        expect(changed).toBeDefined();
        fs.writeFileSync(projectPath(), changed!);
    };

    withDotnet('Move Down on Types.fs breaks the build with FS0039, Move Up fixes it; a file added below it compiles in its place', () => {
        const first = build();
        expect(first.output).not.toMatch(/error FS/);
        expect(first.ok).toBe(true);

        edit(content => moveCompileItem(content, projectDir(), path.join(projectDir(), 'Types.fs'), 'down'));
        const broken = build();
        expect(broken.ok).toBe(false);
        expect(broken.output).toMatch(/error FS0039/);

        edit(content => moveCompileItem(content, projectDir(), path.join(projectDir(), 'Types.fs'), 'up'));
        expect(build().ok).toBe(true);

        // New Item Below on Types.fs: a file that uses Shape compiles there
        const added = path.join(projectDir(), 'Shapes.fs');
        fs.writeFileSync(added, 'module FsOrder.Shapes\n\nlet unit = Square 1.0\n');
        edit(content => insertFsharpItem(content, projectDir(), added, { position: 'below', anchor: path.join(projectDir(), 'Types.fs') }));
        expect(build().ok).toBe(true);
    }, TIMEOUT);
});
