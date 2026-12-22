import { debuggerVariableName, scanInlineValues, InlineValueSpot, valuesByName } from '../../../../../services/debug/inlineValues/inlineValueScanner';

describe('debugger variable names', () => {
    it('drops the type Microsoft\'s debugger adds and keeps netcoredbg\'s plain names', () => {
        expect(debuggerVariableName('count [int]')).toBe('count');
        expect(debuggerVariableName('args [string[]]')).toBe('args');
        expect(debuggerVariableName('map [System.Collections.Generic.Dictionary<string, int[]>]')).toBe('map');
        expect(debuggerVariableName('count')).toBe('count');
    });

    it('maps names to values, the first scope winning', () => {
        const values = valuesByName([
            [{ name: 'count [int]', value: '41' }, { name: 'name [string]', value: '"zebra"' }],
            [{ name: 'count', value: '0' }, { name: 'other', value: 'x' }],
        ]);
        expect([...values]).toEqual([['count', '41'], ['name', '"zebra"'], ['other', 'x']]);
    });
});

/** The stop: the first line containing `marker`, at its first non-blank character */
function stopAt(text: string, marker: string): { line: number; character: number } {
    const lines = text.split('\n');
    const line = lines.findIndex(l => l.includes(marker));
    if (line < 0) {
        throw new Error(`no ${marker}`);
    }
    return { line, character: lines[line].search(/\S/) };
}

/** `line: name, name` per line, for readable expectations */
function byLine(spots: InlineValueSpot[]): Record<number, string[]> {
    const out: Record<number, string[]> = {};
    for (const spot of spots) {
        (out[spot.line] ??= []).push(spot.name);
    }
    return out;
}

const names = (spots: InlineValueSpot[]) => [...new Set(spots.map(spot => spot.name))].sort();

describe('scanInlineValues', () => {
    it('shows the locals and parameters of the method on the lines up to the stop', () => {
        const text = [
            'public static class Program',             // 0
            '{',                                       // 1
            '    public static void Main(string[] args, int times = 2)', // 2
            '    {',                                   // 3
            '        var count = 41;',                 // 4
            '        string name = "zebra";',          // 5
            '        count++;',                        // 6
            '        Console.WriteLine($"{name} {count}");', // 7
            '        var later = 1;',                  // 8
            '    }',                                   // 9
            '}',
        ].join('\n');
        const spots = scanInlineValues(text, stopAt(text, 'count++'));
        expect(byLine(spots)).toEqual({
            2: ['args', 'times'],
            4: ['count'],
            5: ['name'],
            6: ['count'],
        });
        const count = spots.find(spot => spot.line === 4)!;
        expect(text.split('\n')[4].slice(count.start, count.end)).toBe('count');
    });

    it('includes the stopped line and interpolation holes, but not a variable declared at or after the stop', () => {
        const text = [
            'void M()',
            '{',
            '    var name = "a";',
            '    var count = 1;',
            '    var text = $"{name}: {count,5:N0}";',
            '}',
        ].join('\n');
        const spots = scanInlineValues(text, stopAt(text, 'var text'));
        expect(byLine(spots)).toEqual({ 2: ['name'], 3: ['count'], 4: ['name', 'count'] });
    });

    it('a verbatim string that starts with an escaped quote (@"""a"" b") is no raw string: the code after it is read', () => {
        const text = [
            'void M()',
            '{',
            '    var s = @"""quoted"" text";',
            '    var count = 1;',
            '    Next(count);',
            '}',
        ].join('\n');
        expect(names(scanInlineValues(text, stopAt(text, 'Next(')))).toEqual(['count', 's']);
    });

    it('skips comments, strings, members and calls', () => {
        const text = [
            'class C',
            '{',
            '    int count;',
            '    void M(Item item)',
            '    {',
            '        var total = 0; // total and item',
            '        /* count total */',
            '        var s = "total item";',
            '        var v = @"total ""item""";',
            '        var c = \'t\';',
            '        total = item.total + this.count + item?.count;',
            '        Log(total);',
            '        total(1);',
            '        Next(total: 3);',
            '    }',
            '}',
        ].join('\n');
        const spots = scanInlineValues(text, stopAt(text, 'Next('));
        expect(byLine(spots)).toEqual({
            3: ['item'],
            5: ['total'],
            7: ['s'],
            8: ['v'],
            9: ['c'],
            10: ['total', 'item'],
            11: ['total'],
        });
    });

    it('only looks at the method the debugger stopped in', () => {
        const text = [
            'class C',
            '{',
            '    void Other(int other)',
            '    {',
            '        var hidden = other;',
            '    }',
            '',
            '    [Fact]',
            '    public async Task<int> Run(int value)',
            '    {',
            '        var hidden2 = value;',
            '        return hidden2;',
            '    }',
            '}',
        ].join('\n');
        expect(names(scanInlineValues(text, stopAt(text, 'return hidden2')))).toEqual(['hidden2', 'value']);
    });

    it('recognises foreach, for, out var, catch, using, pattern and deconstruction variables', () => {
        const text = [
            'void M(IEnumerable<Item> items, IDictionary<string, int> map)',
            '{',
            '    foreach (var item in items) { Use(item); }',
            '    for (int i = 0, j = 10; i < j; i++) { }',
            '    map.TryGetValue("a", out var found);',
            '    if (items is List<Item> list && list.Count > 0) { }',
            '    var (first, second) = Pair();',
            '    int a = 1, b = 2;',
            '    using var stream = Open();',
            '    try { } catch (IOException ex) { Log(ex); }',
            '    Done(found, list, first, second, a, b, stream);',
            '}',
        ].join('\n');
        const spots = scanInlineValues(text, stopAt(text, 'Done('));
        // item, i, j, ex are out of scope at the stop: neither their declarations nor their uses show
        expect(names(spots)).toEqual(['a', 'b', 'first', 'found', 'items', 'list', 'map', 'second', 'stream']);
    });

    it('recognises switch patterns and does not take a ternary for a declaration', () => {
        const text = [
            'string M(Shape shape, bool wide)',
            '{',
            '    var size = wide ? width : height;',
            '    switch (shape)',
            '    {',
            '        case Circle circle when circle.R > 1:',
            '            return circle.Name;',
            '    }',
            '}',
        ].join('\n');
        expect(names(scanInlineValues(text, stopAt(text, 'return circle')))).toEqual(['circle', 'shape', 'size', 'wide']);
    });

    it('shows a loop variable while stopped inside the loop', () => {
        const text = [
            'void M(int[] values)',
            '{',
            '    var sum = 0;',
            '    foreach (var value in values)',
            '    {',
            '        sum += value;',
            '    }',
            '}',
        ].join('\n');
        expect(byLine(scanInlineValues(text, stopAt(text, 'sum += value')))).toEqual({
            0: ['values'], 2: ['sum'], 3: ['value', 'values'], 5: ['sum', 'value'],
        });
    });

    it('does not take keywords, comparisons or generic arguments for declarations', () => {
        const text = [
            'async Task<int> M(int a, int b, int c, int d)',
            '{',
            '    if (a < b && c > d) { }',
            '    var list = new List<int>();',
            '    Dictionary<string, List<int>> nested = new();',
            '    await Task.Delay(a);',
            '    return d;',
            '}',
        ].join('\n');
        const spots = scanInlineValues(text, stopAt(text, 'return d'));
        expect(names(spots)).toEqual(['a', 'b', 'c', 'd', 'list', 'nested']);
    });

    it('sees the outer locals from inside a lambda, and the lambda\'s own', () => {
        const text = [
            'void M()',
            '{',
            '    var factor = 2;',
            '    Run(() =>',
            '    {',
            '        var inner = factor * 3;',
            '        Log(inner);',
            '    });',
            '}',
        ].join('\n');
        expect(names(scanInlineValues(text, stopAt(text, 'Log(inner)')))).toEqual(['factor', 'inner']);
    });

    it('works in constructors, local functions, property setters and top-level statements', () => {
        const ctor = [
            'class Shop(int id) : Base(id)',
            '{',
            '    public Shop(string name, int size) : base(name)',
            '    {',
            '        var half = size / 2;',
            '        Init(half);',
            '    }',
            '}',
        ].join('\n');
        expect(names(scanInlineValues(ctor, stopAt(ctor, 'Init(')))).toEqual(['half', 'name', 'size']);

        const local = [
            'void M(int outer)',
            '{',
            '    int Twice(int x)',
            '    {',
            '        var y = x * 2;',
            '        return y;',
            '    }',
            '}',
        ].join('\n');
        expect(names(scanInlineValues(local, stopAt(local, 'return y')))).toEqual(['x', 'y']);

        const setter = [
            'class C',
            '{',
            '    private int count;',
            '    public int Count',
            '    {',
            '        get => count;',
            '        set',
            '        {',
            '            var old = count;',
            '            count = value;',
            '        }',
            '    }',
            '}',
        ].join('\n');
        expect(names(scanInlineValues(setter, stopAt(setter, 'count = value')))).toEqual(['old', 'value']);

        const topLevel = [
            'using System;',
            '',
            'var builder = Create(args);',
            'var app = builder.Build();',
            'app.Run();',
        ].join('\n');
        expect(names(scanInlineValues(topLevel, stopAt(topLevel, 'app.Run')))).toEqual(['app', 'builder']);
    });

    it('shows nothing outside a method body (a field initializer, an expression-bodied member)', () => {
        const text = [
            'class C',
            '{',
            '    private int x = Compute();',
            '    int Twice(int y) => y * 2;',
            '}',
        ].join('\n');
        expect(scanInlineValues(text, stopAt(text, 'private int x'))).toEqual([]);
        expect(scanInlineValues(text, stopAt(text, 'int Twice'))).toEqual([]);
    });

    it('keeps to the lines asked for and names each variable once per line', () => {
        const text = [
            'void M(int a)',
            '{',
            '    var b = a + a + a;',
            '    var c = b;',
            '    Use(c);',
            '}',
        ].join('\n');
        const stop = stopAt(text, 'Use(c)');
        expect(byLine(scanInlineValues(text, stop))[2]).toEqual(['b', 'a']);
        expect(byLine(scanInlineValues(text, stop, { startLine: 3, endLine: 10 }))).toEqual({ 3: ['c', 'b'], 4: ['c'] });
    });

    it('ignores preprocessor lines and copes with CRLF line ends and raw strings', () => {
        const text = [
            'void M()',
            '{',
            '#if DEBUG',
            '    var debug = true;',
            '#endif',
            '    var json = """',
            '        { "debug": 1 }',
            '        """;',
            '    Use(json, debug);',
            '}',
        ].join('\r\n');
        expect(byLine(scanInlineValues(text, stopAt(text, 'Use(')))).toEqual({ 3: ['debug'], 5: ['json'], 8: ['json', 'debug'] });
    });
});
