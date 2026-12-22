import { parseHttpFile } from './httpFile';
import { jsonPath, ResolveContext, resolveText, unknownVariables, xPath } from './resolve';

const context = (text: string, overrides: Partial<ResolveContext> = {}): ResolveContext => ({
    variables: parseHttpFile(text).variables,
    environment: {},
    dynamic: call => `<${call}>`,
    named: () => undefined,
    ...overrides,
});

describe('resolveText', () => {
    it('replaces file variables defined before the line, also through other variables', () => {
        const ctx = context('@hostname=localhost\n@port=44320\n@host={{hostname}}:{{port}}\nGET https://{{host}}/x');
        expect(resolveText('https://{{host}}/x', 3, ctx)).toBe('https://localhost:44320/x');
    });

    it('a variable defined after the line is not seen; the last definition before it wins', () => {
        const ctx = context('@a=1\nGET /{{a}}\n###\n@a=2\nGET /{{a}}\n###\n@b=3');
        expect(resolveText('/{{a}}', 1, ctx)).toBe('/1');
        expect(resolveText('/{{a}}', 4, ctx)).toBe('/2');
        expect(() => resolveText('/{{b}}', 4, ctx)).toThrow(/b/);
    });

    it('file variables win over the environment; the environment fills the rest', () => {
        const ctx = context('@HostAddress=https://contoso.com\nGET {{HostAddress}}{{Path}}', {
            environment: { HostAddress: 'https://localhost:7128', Path: '/weatherforecast' },
        });
        expect(resolveText('{{HostAddress}}{{Path}}', 1, ctx)).toBe('https://contoso.com/weatherforecast');
    });

    it('an environment value that failed (an unsupported secret) is the error when used', () => {
        const ctx = context('GET {{secret}}', { environment: { secret: { error: 'no vault' } } });
        expect(() => resolveText('{{secret}}', 0, ctx)).toThrow('no vault');
    });

    it('$ functions go to dynamic, with spaces allowed around the name', () => {
        expect(resolveText('{{ $randomInt 1 5 }}', 0, context(''))).toBe('<$randomInt 1 5>');
    });

    it('a variable that refers to itself with no earlier value is not defined, not a hang', () => {
        expect(() => resolveText('{{a}}', 5, context('@a={{a}}'))).toThrow('The variable a is not defined');
    });

    it('a variable redefined from its earlier value builds on it (each definition sees only the lines before it)', () => {
        const ctx = context('@host=https://localhost\n@host={{host}}/api\n@host={{host}}/v2\nGET {{host}}/todos');
        expect(resolveText('{{host}}/todos', 3, ctx)).toBe('https://localhost/api/v2/todos');
    });

    it('a variable redefined from the environment value of the same name builds on it', () => {
        const ctx = context('@HostAddress={{HostAddress}}/api\nGET {{HostAddress}}', { environment: { HostAddress: 'https://localhost:7128' } });
        expect(resolveText('{{HostAddress}}', 1, ctx)).toBe('https://localhost:7128/api');
    });

    it('request variables: body by JSONPath or *, headers by name, case-insensitive', () => {
        const ctx = context('', {
            named: name => name === 'login' ? {
                request: { headers: [{ name: 'X-Id', value: '7' }], body: '{"user":"u"}' },
                response: { headers: [{ name: 'Location', value: '/todos/1' }], body: '{"token":"abc","n":{"v":[1,2]}}' },
            } : undefined,
        });
        expect(resolveText('Bearer {{login.response.body.$.token}}', 0, ctx)).toBe('Bearer abc');
        expect(resolveText('{{login.response.body.$.n.v[1]}}', 0, ctx)).toBe('2');
        expect(resolveText('{{login.response.body.$.n}}', 0, ctx)).toBe('{"v":[1,2]}');
        expect(resolveText('{{login.response.body.*}}', 0, ctx)).toBe('{"token":"abc","n":{"v":[1,2]}}');
        expect(resolveText('{{login.response.headers.location}}', 0, ctx)).toBe('/todos/1');
        expect(resolveText('{{login.request.headers.X-Id}}', 0, ctx)).toBe('7');
        expect(resolveText('{{login.request.body.$.user}}', 0, ctx)).toBe('u');
    });

    it('request variables: XPath into an XML body, and what finds nothing says so', () => {
        const ctx = context('', {
            named: name => name === 'soap' ? {
                request: { headers: [] },
                response: { headers: [], body: '<?xml version="1.0"?><!-- c --><r><token kind="a &amp; b">x &lt;1&gt;</token><empty/></r>' },
            } : name === 'text' ? {
                request: { headers: [] },
                response: { headers: [], body: 'not json' },
            } : undefined,
        });
        expect(resolveText('{{soap.response.body./r/token}}', 0, ctx)).toBe('x <1>');
        expect(resolveText('{{soap.response.body./r/token/text()}}', 0, ctx)).toBe('x <1>');
        // An attribute's entities are decoded as an element's text is
        expect(resolveText('{{soap.response.body./r/token/@kind}}', 0, ctx)).toBe('a & b');
        expect(resolveText('{{soap.response.body./r/empty}}', 0, ctx)).toBe('');
        expect(() => resolveText('{{soap.response.body./r/missing/deeper}}', 0, ctx)).toThrow('/r/missing/deeper finds nothing in the response of soap');
        // A request without a body: * is empty
        expect(resolveText('[{{soap.request.body.*}}]', 0, ctx)).toBe('[]');
        // Neither JSONPath nor XPath, and JSONPath into a body that is not JSON
        expect(() => resolveText('{{soap.response.body.token}}', 0, ctx)).toThrow('token finds nothing in the response of soap');
        expect(() => resolveText('{{text.response.body.$.a}}', 0, ctx)).toThrow('$.a finds nothing in the response of text');
        expect(() => resolveText('{{soap.response.headers.Location}}', 0, ctx)).toThrow('The response of soap has no header Location');
    });

    it('a request variable of a request not sent yet says to send it first', () => {
        expect(() => resolveText('{{login.response.body.$.token}}', 0, context('')))
            .toThrow(/login/);
    });
});

describe('jsonPath and xPath', () => {
    it('jsonPath: dots, indexes and quoted names', () => {
        const value = { a: { 'b c': [10, { d: 'x' }] } };
        expect(jsonPath(value, "$.a['b c'][1].d")).toBe('x');
        expect(jsonPath(value, '$.a.missing')).toBeUndefined();
    });

    it('xPath: entities and character references are decoded once, in text and attributes', () => {
        const xml = '<r a="&#x41;&amp;lt;"><v>&#169; &amp;amp; &#38; &unknown; &#x110000;</v></r>';
        expect(xPath(xml, '/r/v')).toBe('\u00a9 &amp; & &unknown; &#x110000;');
        expect(xPath(xml, '/r/@a')).toBe('A&lt;');
    });

    it('xPath: element paths, an index and an attribute', () => {
        const xml = '<?xml version="1.0"?><root><token id="t1">abc</token><item>1</item><item>2</item></root>';
        expect(xPath(xml, '/root/token')).toBe('abc');
        expect(xPath(xml, '/root/item[2]')).toBe('2');
        expect(xPath(xml, '/root/token/@id')).toBe('t1');
        expect(xPath(xml, '/root/none')).toBeUndefined();
    });
});

describe('unknownVariables', () => {
    it('names the {{variables}} defined neither in the file before nor in any environment', () => {
        const text = '@a=1\nGET /{{a}}/{{b}}/{{c}}/{{$guid}}/{{login.response.body.$.x}}\n###\n# @name login\nPOST /login';
        expect(unknownVariables(text, new Set(['c']))).toEqual([{ name: 'b', line: 1, start: 11, end: 16 }]);
    });
});
