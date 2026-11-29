// Ported from jomblebee/csharp-solution-explorer (MIT, Copyright (c) 2026 jomblebee): test/solutionExplorer/parsers/xmlTextLines.test.ts
import {
    applyEdits,
    buildXmlTextModel,
    detectNewline,
    diffRange,
    leadingIndent,
    lineEndWithTerminator,
    lineIndexAt,
    lineText,
} from './xmlTextLines';

describe('buildXmlTextModel', () => {
    it('masks comment interiors without moving any offset', () => {
        const text = '<a>\n  <!-- <b>x</b> -->\n</a>\n';
        const model = buildXmlTextModel(text);
        expect(model.masked.length).toBe(text.length);
        expect(model.masked.includes('<b>')).toBe(false);
        expect(model.masked.includes('<!--')).toBe(true); // 'the delimiters stay, so the region is still not markup'
    });

    it('keeps line breaks inside a multi-line comment', () => {
        const model = buildXmlTextModel('<a>\n<!--\n<b/>\n-->\n</a>');
        expect(model.lineStarts.length).toBe(5);
        expect(model.masked.includes('<b/>')).toBe(false);
    });

    it('masks an unterminated comment to the end of the file', () => {
        const model = buildXmlTextModel('<a>\n<!-- <b/>\n');
        expect(model.masked.includes('<b/>')).toBe(false);
    });

    it('records CDATA ranges', () => {
        const text = '<a><![CDATA[ <b/> ]]></a>';
        const model = buildXmlTextModel(text);
        expect(model.cdata.length).toBe(1);
        expect(model.masked.includes('<b/>')).toBe(false);
    });

    it('keeps offsets aligned past a non-BMP character in a comment', () => {
        // The trap: iterating code points instead of UTF-16 units would shift everything after the emoji.
        const text = '<a>\n<!-- 😀 -->\n<b>x</b>\n</a>';
        const model = buildXmlTextModel(text);
        expect(model.masked.length).toBe(text.length);
        expect(model.masked.indexOf('<b>')).toBe(text.indexOf('<b>'));
    });

    it('detects the dominant newline', () => {
        expect(detectNewline('a\r\nb')).toBe('\r\n');
        expect(detectNewline('a\nb')).toBe('\n');
    });
});

describe('line lookups', () => {
    const model = buildXmlTextModel('one\r\ntwo\r\nthree\r\n');

    it('finds the line containing an offset', () => {
        expect(lineIndexAt(model, 0)).toBe(0);
        expect(lineIndexAt(model, 5)).toBe(1);
        expect(lineIndexAt(model, 12)).toBe(2);
    });

    it('returns line text without the terminator', () => {
        expect(lineText(model, 1)).toBe('two');
    });

    it('returns the offset where the next line begins', () => {
        expect(lineEndWithTerminator(model, 0)).toBe(5);
    });

    it('reads indentation of spaces and tabs only', () => {
        expect(leadingIndent('  \t<a/>')).toBe('  \t');
        expect(leadingIndent('<a/>')).toBe('');
    });
});

describe('applyEdits', () => {
    it('applies several non-overlapping edits back to front', () => {
        const text = 'aaa bbb ccc';
        const result = applyEdits(text, [
            { range: { start: 0, end: 3 }, replacement: 'X' },
            { range: { start: 8, end: 11 }, replacement: 'Z' },
        ]);
        expect(result).toBe('X bbb Z');
    });

    it('handles an insertion, where start equals end', () => {
        expect(applyEdits('ab', [{ range: { start: 1, end: 1 }, replacement: '-' }])).toBe('a-b');
    });
});

describe('diffRange', () => {
    it('returns undefined for identical texts', () => {
        expect(diffRange('same', 'same')).toBeUndefined();
    });

    it('narrows a change to the one substring that differs', () => {
        // "enable" → "disable" shares the "able" suffix, so only "en" is replaced.
        const before = '<Nullable>enable</Nullable>';
        const after = '<Nullable>disable</Nullable>';
        const change = diffRange(before, after);
        expect(change).toEqual({ range: { start: 10, end: 12 }, replacement: 'dis' });
        expect(before.slice(10, 12)).toBe('en');
    });

    it('describes a deletion as an empty replacement', () => {
        const change = diffRange('abcdef', 'abef');
        expect(change).toEqual({ range: { start: 2, end: 4 }, replacement: '' });
    });

    it('describes an insertion as a zero-width range', () => {
        const change = diffRange('abef', 'abcdef');
        expect(change).toEqual({ range: { start: 2, end: 2 }, replacement: 'cd' });
    });

    it('round-trips: applying the change reproduces the target', () => {
        const cases: [string, string][] = [
            ['', 'x'],
            ['x', ''],
            ['aaa', 'aba'],
            ['line1\nline2\n', 'line1\nline2\nline3\n'],
            ['<a>\n  <b>1</b>\n</a>', '<a>\n</a>'],
        ];
        for (const [before, after] of cases) {
            const change = diffRange(before, after);
            const applied = change ? applyEdits(before, [change]) : before;
            expect(applied).toBe(after);
        }
    });
});
