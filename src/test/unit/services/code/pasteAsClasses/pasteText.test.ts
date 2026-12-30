import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { indentFor, nullableAt, nullableProperty, projectNullable } from '../../../../../services/code/pasteAsClasses/pasteText';

describe('pasteText', () => {
    it("reads the project's <Nullable>, the last one, not in a comment", () => {
        expect(nullableProperty('<Project><PropertyGroup><Nullable>enable</Nullable></PropertyGroup></Project>')).toBe('enable');
        expect(nullableProperty('<Nullable>enable</Nullable><Nullable Condition="x"> Disable </Nullable>')).toBe('disable');
        expect(nullableProperty('<!-- <Nullable>enable</Nullable> --><TargetFramework>net8.0</TargetFramework>')).toBeUndefined();
    });

    it('takes the last #nullable directive before the cursor, else the project', () => {
        expect(nullableAt('class A {}', 'enable')).toBe(true);
        expect(nullableAt('class A {}', 'annotations')).toBe(true);
        expect(nullableAt('class A {}', 'disable')).toBe(false);
        expect(nullableAt('class A {}', undefined)).toBe(false);
        expect(nullableAt('#nullable enable\nclass A {}', undefined)).toBe(true);
        expect(nullableAt('#nullable enable\n#nullable disable\n', 'enable')).toBe(false);
        expect(nullableAt('#nullable disable\n  #nullable restore\n', 'enable')).toBe(true);
        expect(nullableAt('#nullable enable annotations\n', undefined)).toBe(true);
        // Warnings only: the annotations stay as the project has them
        expect(nullableAt('#nullable enable warnings\n', undefined)).toBe(false);
        expect(nullableAt('// #nullable enable\n', undefined)).toBe(false);
    });

    it("finds <Nullable> in the file's project, else in a Directory.Build.props above it", async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'paste-nullable-'));
        try {
            fs.writeFileSync(path.join(root, 'Directory.Build.props'), '<Project><PropertyGroup><Nullable>enable</Nullable></PropertyGroup></Project>');
            fs.mkdirSync(path.join(root, 'App', 'Models'), { recursive: true });
            fs.writeFileSync(path.join(root, 'App', 'App.csproj'), '<Project Sdk="Microsoft.NET.Sdk"></Project>');
            expect(await projectNullable(path.join(root, 'App', 'Models', 'Dto.cs'))).toBe('enable');
            fs.writeFileSync(path.join(root, 'App', 'App.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><Nullable>disable</Nullable></PropertyGroup></Project>');
            expect(await projectNullable(path.join(root, 'App', 'Models', 'Dto.cs'))).toBe('disable');
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    it("indents in the editor's unit, every line after the first like the line the cursor is in", () => {
        const code = 'public class A\n{\n    public int a { get; set; }\n}\n\npublic class B\n{\n}';
        expect(indentFor(code, '    ', '    ', '\n')).toBe('public class A\n    {\n        public int a { get; set; }\n    }\n\n    public class B\n    {\n    }');
        expect(indentFor(code, '\t', '\t', '\r\n')).toBe('public class A\r\n\t{\r\n\t\tpublic int a { get; set; }\r\n\t}\r\n\r\n\tpublic class B\r\n\t{\r\n\t}');
        expect(indentFor('a\n    b\n        c', '', '  ', '\n')).toBe('a\n  b\n    c');
    });
});
