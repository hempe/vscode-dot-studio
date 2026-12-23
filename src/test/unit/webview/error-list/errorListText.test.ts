import { messageParts, rowsAsText } from '../../../../webview/error-list/errorListText';
import { ErrorListRow } from '../../../../types/errorList';

const row = (over: Partial<ErrorListRow>): ErrorListRow => ({
    id: 'x', severity: 'error', code: 'CS0103', message: "The name 'foo' does not exist in the current context", project: 'Api',
    file: 'Orders/Order.cs', filePath: '/repo/Api/Orders/Order.cs', line: 12, column: 5, ...over,
});

describe('rowsAsText (Copy, as Visual Studio copies Error List rows)', () => {
    it('writes a header line and one line per row, the columns separated by tabs, the file with its full path', () => {
        expect(rowsAsText([row({}), row({ severity: 'warning', code: 'CS0168', message: 'unused', line: 3 })])).toBe([
            'Severity\tCode\tDescription\tProject\tFile\tLine',
            "Error\tCS0103\tThe name 'foo' does not exist in the current context\tApi\t/repo/Api/Orders/Order.cs\t12",
            'Warning\tCS0168\tunused\tApi\t/repo/Api/Orders/Order.cs\t3',
        ].join('\n'));
    });

    it('calls infos Message, as Visual Studio does, and leaves the code empty when there is none', () => {
        expect(rowsAsText([row({ severity: 'info', code: undefined, message: 'hint' })]).split('\n')[1]).toBe('Message\t\thint\tApi\t/repo/Api/Orders/Order.cs\t12');
    });

    it('keeps a row on one line: line breaks and tabs in the description become spaces', () => {
        expect(rowsAsText([row({ message: 'first\r\nsecond\tthird' })]).split('\n')[1]).toContain('\tfirst second third\t');
    });
});

describe('messageParts (links in the description)', () => {
    it('splits a description into text and http(s) links', () => {
        expect(messageParts('See https://aka.ms/x?a=1 and http://example.com/p for more')).toEqual([
            'See ', { url: 'https://aka.ms/x?a=1' }, ' and ', { url: 'http://example.com/p' }, ' for more',
        ]);
    });

    it('leaves punctuation after a URL out of the link', () => {
        expect(messageParts('Read https://learn.microsoft.com/dotnet/a.')).toEqual(['Read ', { url: 'https://learn.microsoft.com/dotnet/a' }, '.']);
        expect(messageParts('(see https://example.com/a), then')).toEqual(['(see ', { url: 'https://example.com/a' }, '), then']);
        expect(messageParts("'https://example.com/b'")).toEqual(["'", { url: 'https://example.com/b' }, "'"]);
    });

    it('keeps balanced parentheses of a URL (Wikipedia-style)', () => {
        expect(messageParts('https://en.wikipedia.org/wiki/A_(b)')).toEqual([{ url: 'https://en.wikipedia.org/wiki/A_(b)' }]);
    });

    it('links nothing else: no scheme, other schemes', () => {
        expect(messageParts('www.example.com javascript:alert(1) file:///etc/passwd')).toEqual(['www.example.com javascript:alert(1) file:///etc/passwd']);
        expect(messageParts('')).toEqual([]);
    });
});
