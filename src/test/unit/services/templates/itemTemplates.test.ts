import {
    BUILTIN_ITEMS, VB_ITEMS, builtinItemContent, itemBaseName, namespaceSegment, projectLanguage, replaceNamespace, vbItemContent,
} from '../../../../services/templates/itemTemplates';

describe('built-in items', () => {
    it('offers the basic C# types with Visual Studio default names', () => {
        expect(BUILTIN_ITEMS.map(item => [item.label, item.defaultName])).toEqual([
            ['Class', 'Class1.cs'], ['Interface', 'Interface1.cs'], ['Record', 'Record1.cs'], ['Enum', 'Enum1.cs'], ['Struct', 'Struct1.cs'],
        ]);
    });

    it('writes a file-scoped namespace and an empty type', () => {
        expect(builtinItemContent('record', 'Customer', 'Demo.Models')).toBe('namespace Demo.Models;\n\npublic record Customer\n{\n}\n');
        expect(builtinItemContent('interface', 'IRepository', 'Demo', '\r\n')).toBe('namespace Demo;\r\n\r\npublic interface IRepository\r\n{\r\n}\r\n');
    });
});

describe('Visual Basic items (#195)', () => {
    it('offers Visual Studio\'s Class, Interface, Module and Code File with its default names', () => {
        expect(VB_ITEMS.map(item => [item.label, item.defaultName])).toEqual([
            ['Class', 'Class1.vb'], ['Interface', 'Interface1.vb'], ['Module', 'Module1.vb'], ['Code File', 'CodeFile1.vb'],
        ]);
    });

    it('writes the type as Visual Studio does: no namespace (the project\'s root namespace applies), an empty body', () => {
        expect(vbItemContent('vbClass', 'Customer')).toBe('Public Class Customer\n\nEnd Class\n');
        expect(vbItemContent('vbInterface', 'IRepository', '\r\n')).toBe('Public Interface IRepository\r\n\r\nEnd Interface\r\n');
        expect(vbItemContent('vbModule', 'Helpers')).toBe('Module Helpers\n\nEnd Module\n');
        expect(vbItemContent('vbCodeFile', 'Anything')).toBe('');
    });
});

describe('names', () => {
    it('drops a typed extension', () => {
        expect(itemBaseName('Counter.razor')).toBe('Counter');
        expect(itemBaseName('ValuesController.cs')).toBe('ValuesController');
        expect(itemBaseName('Index')).toBe('Index');
    });
});

describe('namespaces', () => {
    it('replaces the first file-scoped or block namespace', () => {
        expect(replaceNamespace('using X;\n\nnamespace MyApp.Namespace;\n\npublic class A {}', 'Demo.Controllers'))
            .toBe('using X;\n\nnamespace Demo.Controllers;\n\npublic class A {}');
        expect(replaceNamespace('namespace MyApp.Namespace\n{\n    class A {}\n}', 'Demo')).toBe('namespace Demo\n{\n    class A {}\n}');
        expect(replaceNamespace('@page "/x"\n<h3>X</h3>', 'Demo')).toBe('@page "/x"\n<h3>X</h3>');
    });

    it('turns folder names into identifiers like Visual Studio', () => {
        expect(namespaceSegment('Connected Services')).toBe('Connected_Services');
        expect(namespaceSegment('my-feature')).toBe('my_feature');
        expect(namespaceSegment('2024')).toBe('_2024');
        expect(namespaceSegment('Models')).toBe('Models');
    });

    it('knows the project language by extension', () => {
        expect(projectLanguage('/a/A.csproj')).toBe('C#');
        expect(projectLanguage('/a/A.fsproj')).toBe('F#');
        expect(projectLanguage('/a/A.vbproj')).toBe('VB');
    });
});
