// The .http file format in Visual Studio's dialect (https://learn.microsoft.com/aspnet/core/test/http-files): requests separated by
// lines starting with ###, `METHOD URL [HTTP/version]`, headers on the following lines, the body after a blank line, `#` and `//`
// comment lines, `@name=value` variables and `# @name x` request names. No vscode here (unit-tested).

export const HTTP_LANGUAGE = 'http';
/** The response tab's documents: in the http language too (for its colours), but not a file of requests */
export const RESPONSE_SCHEME = 'shinobi-http-response';

/** Whether a document holds requests to send: a .http or .rest file, not the response tab */
export const isRequestDocument = (languageId: string, scheme: string) => languageId === HTTP_LANGUAGE && scheme !== RESPONSE_SCHEME;

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'TRACE', 'CONNECT'] as const;

export interface HttpHeader {
    name: string;
    value: string;
}

export interface HttpRequestBlock {
    /** From a `# @name x` or `// @name x` comment before the request line */
    name?: string;
    method: string;
    /** As written, with its {{variables}} */
    url: string;
    version?: string;
    headers: HttpHeader[];
    body?: string;
    /** Zero-based line of the request line (where Send Request shows) */
    line: number;
    /** The block's first and last line (from the line after a ### to the line before the next) */
    startLine: number;
    endLine: number;
}

export interface HttpFileVariable {
    name: string;
    value: string;
    line: number;
}

export interface ParsedHttpFile {
    requests: HttpRequestBlock[];
    variables: HttpFileVariable[];
}

const separator = /^###/;
const comment = /^\s*(#|\/\/)/;
const nameComment = /^\s*(?:#|\/\/)\s*@name\s*=?\s*(\S+)\s*$/;
const variable = /^\s*@([^\s=]+)\s*=\s*(.*?)\s*$/;
const requestLine = new RegExp(`^\\s*(?:(${HTTP_METHODS.join('|')})\\s+)?(\\S.*?)(?:\\s+(HTTP\\/[\\d.]+))?\\s*$`, 'i');
const header = /^\s*([^\s:]+)\s*:\s*(.*?)\s*$/;

export function parseHttpFile(text: string): ParsedHttpFile {
    const lines = text.split(/\r?\n/);
    const requests: HttpRequestBlock[] = [];
    const variables: HttpFileVariable[] = [];
    let start = 0;
    for (let i = 0; i <= lines.length; i++) {
        if (i === lines.length || separator.test(lines[i])) {
            const request = parseBlock(lines, start, i - 1, variables);
            if (request) {
                requests.push(request);
            }
            start = i + 1;
        }
    }
    return { requests, variables };
}

function parseBlock(lines: string[], startLine: number, endLine: number, variables: HttpFileVariable[]): HttpRequestBlock | undefined {
    let name: string | undefined;
    let i = startLine;
    // Before the request line: blank lines, comments (one may name the request) and variables
    for (; i <= endLine; i++) {
        const line = lines[i];
        const named = nameComment.exec(line);
        if (named) {
            name = named[1];
            continue;
        }
        if (!line.trim() || comment.test(line)) {
            continue;
        }
        const defined = variable.exec(line);
        if (defined) {
            variables.push({ name: defined[1], value: defined[2], line: i });
            continue;
        }
        break;
    }
    if (i > endLine) {
        return undefined;
    }
    const request = requestLine.exec(lines[i]);
    if (!request) {
        return undefined;
    }
    const line = i;
    const headers: HttpHeader[] = [];
    for (i++; i <= endLine && lines[i].trim(); i++) {
        if (comment.test(lines[i])) {
            continue;
        }
        const found = header.exec(lines[i]);
        if (found) {
            headers.push({ name: found[1], value: found[2] });
        }
    }
    const bodyLines = lines.slice(i + 1, endLine + 1).filter(text => !comment.test(text));
    while (bodyLines.length && !bodyLines[bodyLines.length - 1].trim()) {
        bodyLines.pop();
    }
    while (bodyLines.length && !bodyLines[0].trim()) {
        bodyLines.shift();
    }
    return {
        ...(name ? { name } : {}),
        method: (request[1] ?? 'GET').toUpperCase(),
        url: request[2],
        ...(request[3] ? { version: request[3] } : {}),
        headers,
        ...(bodyLines.length ? { body: bodyLines.join('\n') } : {}),
        line,
        startLine,
        endLine,
    };
}

/** The request whose block holds `line` (Send Request from the keyboard: the request at the cursor) */
export function requestAt(requests: HttpRequestBlock[], line: number): HttpRequestBlock | undefined {
    return requests.find(request => line >= request.startLine && line <= request.endLine);
}
