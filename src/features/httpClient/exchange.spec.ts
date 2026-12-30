import { parseHttpFile } from './httpFile';
import { buildRequest, formatResponse, responseBodyText } from './exchange';
import type { ResolveContext } from './resolve';

describe('buildRequest', () => {
    it('resolves the URL, headers and body of a request', () => {
        const text = '@id=5\nPOST {{host}}/todos/{{id}}\nContent-Type: application/json\nX-Id: {{id}}\n\n{"id": {{id}}}';
        const parsed = parseHttpFile(text);
        const ctx: ResolveContext = { variables: parsed.variables, environment: { host: 'http://h' }, dynamic: () => '', named: () => undefined };
        expect(buildRequest(parsed.requests[0], ctx)).toEqual({
            method: 'POST',
            url: 'http://h/todos/5',
            headers: [{ name: 'Content-Type', value: 'application/json' }, { name: 'X-Id', value: '5' }],
            body: '{"id": 5}',
        });
    });
});

describe('formatResponse', () => {
    it('says when the response was cut at the limit', () => {
        const cut = { status: 200, statusText: 'OK', httpVersion: '1.1', url: 'http://h/big', elapsedMs: 5,
            headers: [{ name: 'Content-Type', value: 'text/plain' }], body: Buffer.from('abc'), cut: true };
        expect(formatResponse({ method: 'GET', url: 'http://h/big', headers: [] }, cut).split('\n').slice(0, 3)).toEqual([
            '# GET http://h/big', '# 5 ms, 3 bytes', '# Response larger than 64 MB, cut',
        ]);
    });


    const response = (body: string, contentType = 'application/json') => ({
        status: 201, statusText: 'Created', httpVersion: '1.1', url: 'http://h/todos', elapsedMs: 12,
        headers: [{ name: 'Content-Type', value: contentType }], body: Buffer.from(body),
    });

    it('the request, time and size as comments, then status line, headers and the body (JSON indented)', () => {
        expect(formatResponse({ method: 'POST', url: 'http://h/todos', headers: [] }, response('{"a":1}'))).toBe([
            '# POST http://h/todos',
            '# 12 ms, 7 bytes',
            'HTTP/1.1 201 Created',
            'Content-Type: application/json',
            '',
            '{',
            '  "a": 1',
            '}',
            '',
        ].join('\n'));
    });

    it('a body that is not text says what it is', () => {
        expect(responseBodyText(response('\u0000\u0001\u0002', 'image/png'))).toBe('(3 bytes of image/png)');
        expect(responseBodyText(response('plain', 'text/plain; charset=utf-8'))).toBe('plain');
        expect(responseBodyText(response('not json', 'application/json'))).toBe('not json');
    });
});
