import { classLineInSymbols, classLineInText, locateClass, parseTypeName } from '../../../../services/testing/classLocation';

const lines = (...text: string[]) => text.join('\n');

describe('parseTypeName', () => {
    it.each([
        ['Shop.Tests.OrderTests', 'OrderTests', 0],
        ['OrderTests', 'OrderTests', 0],
        ['Shop.Tests.Outer+Inner', 'Inner', 0],
        ['Shop.Tests.Outer.Inner', 'Inner', 0],
        ['Shop.Tests.GenericTests`1', 'GenericTests', 1],
        ['Shop.Tests.GenericTests`2[[System.Int32, System.Private.CoreLib],[System.String, System.Private.CoreLib]]', 'GenericTests', 2],
        ['Shop.Tests.GenericTests<System.Int32>', 'GenericTests', 1],
        ['Shop.Tests.GenericTests<Dictionary<System.Int32, System.String>, System.String>', 'GenericTests', 2],
        ['Shop.Tests.Outer`1+Inner', 'Inner', 0],
        ['Shop.Tests.FixtureTests(1,"a.b")', 'FixtureTests', 0],
    ])('%s → %s, arity %d', (type, name, arity) => {
        expect(parseTypeName(type)).toEqual({ name, arity });
    });
});

describe('classLineInText', () => {
    it('finds the class declaration line in a file-scoped namespace', () => {
        const text = lines(
            'using Xunit;',
            '',
            'namespace Shop.Tests;',
            '',
            'public class OrderTests',
            '{',
            '    [Fact]',
            '    public void Adds() { }',
            '}');
        expect(classLineInText(text, 'OrderTests.cs', 'Shop.Tests.OrderTests', 7)).toBe(5);
    });

    it('takes the line of the name, not of the attribute above it', () => {
        const text = lines('[TestClass]', 'public sealed class OrderTests', '{', '    [TestMethod] public void A() { }', '}');
        expect(classLineInText(text, 'a.cs', 'OrderTests', 4)).toBe(2);
    });

    it('nested classes: the inner one for Outer+Inner and Outer.Inner, the outer one for Outer', () => {
        const text = lines(
            'namespace Shop.Tests',
            '{',
            '    public class Outer',
            '    {',
            '        public class Inner',
            '        {',
            '            [Fact] public void InInner() { }',
            '        }',
            '',
            '        [Fact] public void InOuter() { }',
            '    }',
            '}');
        expect(classLineInText(text, 'a.cs', 'Shop.Tests.Outer+Inner', 7)).toBe(5);
        expect(classLineInText(text, 'a.cs', 'Shop.Tests.Outer.Inner', 7)).toBe(5);
        expect(classLineInText(text, 'a.cs', 'Shop.Tests.Outer', 10)).toBe(3);
    });

    it('two nested classes of the same name: the one the test is in', () => {
        const text = lines(
            'public class First',
            '{',
            '    public class WhenEmpty { [Fact] public void A() { } }',
            '}',
            'public class Second',
            '{',
            '    public class WhenEmpty',
            '    {',
            '        [Fact] public void B() { }',
            '    }',
            '}');
        expect(classLineInText(text, 'a.cs', 'Second+WhenEmpty', 9)).toBe(7);
        expect(classLineInText(text, 'a.cs', 'First+WhenEmpty', 3)).toBe(3);
    });

    it('generic classes: by their number of type parameters', () => {
        const text = lines(
            'public class ListTests',
            '{',
            '    [Test] public void A() { }',
            '}',
            '[TestFixture(typeof(int))]',
            'public class ListTests<T> where T : class, new()',
            '{',
            '    [Test] public void B() { }',
            '}',
            'public class MapTests<TKey, TValue>',
            '{',
            '    [Test] public void C() { }',
            '}');
        expect(classLineInText(text, 'a.cs', 'ListTests`1', 8)).toBe(6);
        expect(classLineInText(text, 'a.cs', 'ListTests<System.Int32>', 8)).toBe(6);
        expect(classLineInText(text, 'a.cs', 'ListTests', 8)).toBe(1);
        expect(classLineInText(text, 'a.cs', 'MapTests`2', 12)).toBe(10);
        expect(classLineInText(text, 'a.cs', 'MapTests`1', 12)).toBeUndefined();
    });

    it('partial classes: the part the test is in', () => {
        const text = lines(
            'public partial class OrderTests',
            '{',
            '    [Fact] public void A() { }',
            '}',
            '',
            'public partial class OrderTests',
            '{',
            '    [Fact] public void B() { }',
            '}');
        expect(classLineInText(text, 'a.cs', 'OrderTests', 8)).toBe(6);
        expect(classLineInText(text, 'a.cs', 'OrderTests', 3)).toBe(1);
    });

    it('records are classes too', () => {
        expect(classLineInText(lines('public record class A', '{', '    [Fact] public void T() { }', '}'), 'a.cs', 'A', 3)).toBe(1);
        expect(classLineInText(lines('public record A()', '{', '    [Fact] public void T() { }', '}'), 'a.cs', 'A', 3)).toBe(1);
    });

    it('not found: nothing, rather than a wrong line', () => {
        const text = lines(
            '// class OrderTests used to be here',
            'public class BaseTests',
            '{',
            '    const string Name = "class OrderTests";',
            '    /* class OrderTests */',
            '    [Fact] public void Inherited() { }',
            '}',
            'public class OrderTests : BaseTests { }');
        // The test was inherited: its line is in the base class, the class declaration comes after it
        expect(classLineInText(text, 'a.cs', 'OrderTests', 6)).toBeUndefined();
        expect(classLineInText(text, 'a.cs', 'Missing', 6)).toBeUndefined();
        expect(classLineInText('', 'a.cs', 'OrderTests', 1)).toBeUndefined();
    });

    it('without a test line: only a single declaration', () => {
        expect(classLineInText(lines('class A { }'), 'a.cs', 'A', undefined)).toBe(1);
        expect(classLineInText(lines('partial class A { }', 'partial class A { }'), 'a.cs', 'A', undefined)).toBeUndefined();
    });

    it('ignores strings and comments, also verbatim and raw strings', () => {
        const text = lines(
            'var a = @"',
            'class A";',
            'var b = """',
            '    class A',
            '    """;',
            'class B',
            '{',
            '    [Fact] public void T() { }',
            '}');
        expect(classLineInText(text, 'a.cs', 'A', 8)).toBeUndefined();
        expect(classLineInText(text, 'a.cs', 'B', 8)).toBe(6);
    });

    it('Visual Basic: Class, Module, (Of T), not End Class, case-insensitive', () => {
        const text = lines(
            "' Class OrderTests in a comment",
            'Namespace Shop.Tests',
            '    <TestClass>',
            '    Public Class OrderTests',
            '        <TestMethod> Public Sub A()',
            '        End Sub',
            '    End Class',
            '    Public Class ListTests(Of T)',
            '        <Test> Public Sub B()',
            '        End Sub',
            '    End Class',
            '    public module helpers',
            '        <Fact> Sub C()',
            '        End Sub',
            '    End Module',
            'End Namespace');
        expect(classLineInText(text, 'a.vb', 'Shop.Tests.OrderTests', 5)).toBe(4);
        expect(classLineInText(text, 'a.vb', 'Shop.Tests.ListTests`1', 9)).toBe(8);
        expect(classLineInText(text, 'a.vb', 'Shop.Tests.Helpers', 13)).toBe(12);
    });

    it('F#: type, module and double-backtick names', () => {
        const text = lines(
            'namespace Shop.Tests',
            '',
            '// type OrderTests',
            '[<TestClass>]',
            'type OrderTests() =',
            '    [<TestMethod>]',
            '    member _.Adds() = ()',
            '',
            'type ListTests<\'T>() =',
            '    [<Test>] member _.B() = ()',
            '',
            'module ``Pricing tests`` =',
            '    [<Fact>]',
            '    let ``adds up`` () = ()');
        expect(classLineInText(text, 'a.fs', 'Shop.Tests.OrderTests', 7)).toBe(5);
        expect(classLineInText(text, 'a.fs', 'Shop.Tests.ListTests`1', 10)).toBe(9);
        expect(classLineInText(text, 'a.fs', 'Shop.Tests.Pricing tests', 14)).toBe(12);
    });

    it('F#: a top-level module with its namespace in the name', () => {
        expect(classLineInText(lines('module Shop.Tests.Pricing', '', '[<Fact>]', 'let adds () = ()'), 'a.fs', 'Shop.Tests.Pricing', 4)).toBe(1);
    });
});

/** A document symbol as the language server sends it (0-based lines) */
const symbol = (name: string, kind: number, start: number, end: number, nameLine = start, children: any[] = []) => ({
    name, kind, range: { start: { line: start }, end: { line: end } }, selectionRange: { start: { line: nameLine }, end: { line: nameLine } }, children,
});
const CLASS = 4;
const NAMESPACE = 2;
const METHOD = 5;

describe('classLineInSymbols', () => {
    const symbols = [symbol('Shop.Tests', NAMESPACE, 0, 30, 0, [
        symbol('Outer', CLASS, 2, 20, 3, [
            symbol('Inner', CLASS, 5, 10, 6, [symbol('InInner()', METHOD, 8, 8)]),
            symbol('InOuter()', METHOD, 12, 12),
        ]),
        symbol('GenericTests<T>', CLASS, 22, 28, 22),
    ])];

    it('the class whose range holds the test, at the line of its name', () => {
        expect(classLineInSymbols(symbols, 'Shop.Tests.Outer+Inner', 9)).toBe(7);
        expect(classLineInSymbols(symbols, 'Shop.Tests.Outer', 13)).toBe(4);
        expect(classLineInSymbols(symbols, 'Shop.Tests.GenericTests`1', 25)).toBe(23);
    });

    it('nothing when no class of that name holds the test, or the server sent no symbols', () => {
        expect(classLineInSymbols(symbols, 'Shop.Tests.Inner', 14)).toBeUndefined();
        expect(classLineInSymbols(symbols, 'Shop.Tests.GenericTests', 25)).toBeUndefined();
        expect(classLineInSymbols([], 'A', 1)).toBeUndefined();
        // SymbolInformation (no selectionRange) has no line of the name
        expect(classLineInSymbols([{ name: 'A', kind: CLASS, location: { range: { start: { line: 0 }, end: { line: 5 } } } }], 'A', 2)).toBeUndefined();
    });
});

describe('locateClass', () => {
    const text = lines('public class A', '{', '    [Fact] public void T() { }', '}');

    it('prefers the language server\'s symbols', async () => {
        const found = await locateClass('a.cs', 'A', 3, { symbols: async () => [symbol('A', CLASS, 0, 5, 1)], text: () => text });
        expect(found).toBe(2);
    });

    it('falls back to the text when the server has no symbols or none that match', async () => {
        expect(await locateClass('a.cs', 'A', 3, { symbols: async () => undefined, text: () => text })).toBe(1);
        expect(await locateClass('a.cs', 'A', 3, { symbols: async () => [symbol('B', CLASS, 0, 5)], text: () => text })).toBe(1);
        expect(await locateClass('a.cs', 'A', 3, { symbols: async () => { throw new Error('no server'); }, text: () => text })).toBe(1);
    });

    it('nothing when the file can\'t be read', async () => {
        expect(await locateClass('a.cs', 'A', 3, { symbols: async () => undefined, text: () => undefined })).toBeUndefined();
    });
});
