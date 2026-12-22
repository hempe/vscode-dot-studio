import { isRequestDocument, parseHttpFile, requestAt, RESPONSE_SCHEME } from './httpFile';

describe('isRequestDocument', () => {
    it('a .http or .rest document, not the response tab (also http, but sending its text sent the response as a request)', () => {
        expect(isRequestDocument('http', 'file')).toBe(true);
        expect(isRequestDocument('http', 'untitled')).toBe(true);
        expect(isRequestDocument('http', RESPONSE_SCHEME)).toBe(false);
        expect(isRequestDocument('csharp', 'file')).toBe(false);
    });
});

describe('parseHttpFile (Visual Studio dialect)', () => {
    it('splits requests at ### lines, with method, URL and HTTP version', () => {
        const file = parseHttpFile([
            'GET https://localhost:7220/weatherforecast',
            '',
            '###',
            '',
            'GET https://localhost:7220/weatherforecast?date=2023-05-11 HTTP/3',
            '',
            '###',
        ].join('\n'));
        expect(file.requests.map(r => [r.method, r.url, r.version, r.line])).toEqual([
            ['GET', 'https://localhost:7220/weatherforecast', undefined, 0],
            ['GET', 'https://localhost:7220/weatherforecast?date=2023-05-11', 'HTTP/3', 4],
        ]);
    });

    it('reads headers right after the request line and the body after a blank line', () => {
        const file = parseHttpFile([
            'POST https://localhost:7220/weatherforecast',
            'Content-Type: application/json',
            'Accept-Language: en-US,en;q=0.5',
            '',
            '{',
            '    "date": "2023-05-10"',
            '}',
            '',
            '###',
        ].join('\r\n'));
        const [request] = file.requests;
        expect(request.headers).toEqual([
            { name: 'Content-Type', value: 'application/json' },
            { name: 'Accept-Language', value: 'en-US,en;q=0.5' },
        ]);
        expect(request.body).toBe('{\n    "date": "2023-05-10"\n}');
        expect(request.startLine).toBe(0);
        expect(request.endLine).toBe(7);
    });

    it('ignores # and // comment lines, also in headers and the body', () => {
        const file = parseHttpFile([
            '# a comment',
            '// another',
            'POST {{host}}/todos',
            '# not a header',
            'Content-Type: application/json',
            '',
            '{',
            '  //Todo',
            '}',
        ].join('\n'));
        const [request] = file.requests;
        expect(request.url).toBe('{{host}}/todos');
        expect(request.headers).toEqual([{ name: 'Content-Type', value: 'application/json' }]);
        expect(request.body).toBe('{\n}');
    });

    it('collects @name=value variables with their line, before the requests that use them', () => {
        const file = parseHttpFile([
            '@hostname=localhost',
            '@port = 44320',
            '@host={{hostname}}:{{port}}',
            'GET https://{{host}}/api/search/tool',
        ].join('\n'));
        expect(file.variables).toEqual([
            { name: 'hostname', value: 'localhost', line: 0 },
            { name: 'port', value: '44320', line: 1 },
            { name: 'host', value: '{{hostname}}:{{port}}', line: 2 },
        ]);
        expect(file.requests[0].line).toBe(3);
    });

    it('names a request with # @name or // @name', () => {
        const file = parseHttpFile([
            '# @name login',
            '',
            'POST https://contoso.com/api/login HTTP/1.1',
            '###',
            '// @name second',
            'https://contoso.com/api/other',
        ].join('\n'));
        expect(file.requests.map(r => [r.name, r.method, r.url])).toEqual([
            ['login', 'POST', 'https://contoso.com/api/login'],
            ['second', 'GET', 'https://contoso.com/api/other'],
        ]);
    });

    it('accepts a separator with text after ### and skips blocks without a request', () => {
        const file = parseHttpFile(['### first', '# only a comment', '### second', 'DELETE /x'].join('\n'));
        expect(file.requests.map(r => [r.method, r.url, r.line])).toEqual([['DELETE', '/x', 3]]);
    });

    it('requestAt: the request whose block holds a line', () => {
        const { requests } = parseHttpFile('GET /a\n\n###\n# c\nGET /b\nX: 1\n');
        expect(requestAt(requests, 1)?.url).toBe('/a');
        expect(requestAt(requests, 3)?.url).toBe('/b');
        expect(requestAt(requests, 2)).toBeUndefined();
    });

    it('lowercase methods are methods too', () => {
        expect(parseHttpFile('get https://x').requests[0].method).toBe('GET');
    });
});
