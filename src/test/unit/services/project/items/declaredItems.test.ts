import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { declaredItems } from '../../../../../services/project/items/declaredItems';

describe('declaredItems: wildcard includes of a project MSBuild cannot read', () => {
    let dir: string;

    const write = (relative: string, content = '') => {
        const full = path.join(dir, relative);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content);
    };

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'declared-items-'));
        for (const file of ['Scripts/a.sql', 'Scripts/sub/b.sql', 'Scripts/.hidden.sql', 'Scripts/c.txt', 'Tables/t1.sql', 'Tables/t22.sql', '{x}.sql']) {
            write(file);
        }
        write('Db.sqlproj', [
            '<Project>',
            '  <ItemGroup>',
            '    <Build Include="Scripts\\**\\*.sql" />',
            '    <None Include="Tables/t?.sql" />',
            '    <Content Include="{x}.sql" />',
            '  </ItemGroup>',
            '</Project>',
        ].join('\n'));
    });

    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('** takes every folder (none too), * stays in one name and takes dotfiles, ? is one character, braces are literal', async () => {
        const items = await declaredItems(path.join(dir, 'Db.sqlproj'));
        const included = (relative: string) => items.isIncluded(path.join(dir, relative));
        expect(included('Scripts/a.sql')).toBe(true);
        expect(included('Scripts/sub/b.sql')).toBe(true);
        expect(included('Scripts/.hidden.sql')).toBe(true);
        expect(included('Scripts/c.txt')).toBe(false);
        expect(included('Tables/t1.sql')).toBe(true);
        expect(included('Tables/t22.sql')).toBe(false);
        expect(included('{x}.sql')).toBe(true);
        expect(items.itemTypeOf(path.join(dir, 'Scripts/sub/b.sql'))).toBe('Build');
    });
});
