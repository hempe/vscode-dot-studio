// {{…}} in .http files, as Visual Studio resolves them: file variables defined earlier (the last one before the line wins) over the
// environment's, {{$…}} functions, and request variables `{{name.(response|request).(body|headers).(*|JSONPath|XPath|header)}}`.
import { t } from '../../core/i18n';
import type { HttpFileVariable, HttpHeader } from './httpFile';
import { parseHttpFile } from './httpFile';

/** An environment value, or why it has none (a secret provider we cannot read) */
export type EnvValue = string | { error: string };

/** A sent request and its response, kept for request variables */
export interface StoredExchange {
    request: { headers: HttpHeader[]; body?: string };
    response: { headers: HttpHeader[]; body: string };
}

export interface ResolveContext {
    variables: HttpFileVariable[];
    environment: Record<string, EnvValue>;
    /** The value of a {{$…}} function (the text inside the braces) */
    dynamic(call: string): string;
    /** The last exchange of the request with that name, undefined when it has not been sent */
    named(name: string): StoredExchange | undefined;
}

export const VARIABLE_REFERENCE = /\{\{\s*(.*?)\s*\}\}/g;
const REQUEST_VARIABLE = /^([^.\s]+)\.(request|response)\.(body|headers)\.(.+)$/;

/** `text` (on `line` of the file) with its {{…}} replaced; throws with a message for the user when one has no value */
export function resolveText(text: string, line: number, ctx: ResolveContext): string {
    return text.replace(VARIABLE_REFERENCE, (_whole, inner: string) => resolveReference(inner, line, ctx));
}

function resolveReference(inner: string, line: number, ctx: ResolveContext): string {
    if (inner.startsWith('$')) {
        return ctx.dynamic(inner);
    }
    const defined = [...ctx.variables].reverse().find(variable => variable.name === inner && variable.line < line);
    if (defined) {
        // A definition sees only the lines before it, so the lines go down and there is no cycle: `@host = {{host}}/api` builds on the
        // earlier value of host (or the environment's)
        return resolveText(defined.value, defined.line, ctx);
    }
    if (Object.prototype.hasOwnProperty.call(ctx.environment, inner)) {
        const value = ctx.environment[inner];
        if (typeof value !== 'string') {
            throw new Error(value.error);
        }
        return value;
    }
    const reference = REQUEST_VARIABLE.exec(inner);
    if (reference) {
        return requestVariable(reference, ctx);
    }
    throw new Error(t('The variable {0} is not defined', inner));
}

function requestVariable([, name, which, part, path]: RegExpExecArray, ctx: ResolveContext): string {
    const exchange = ctx.named(name);
    if (!exchange) {
        throw new Error(t('Send the request {0} first: {1} uses its response', name, `{{${name}.${which}.${part}.${path}}}`));
    }
    const message = which === 'response' ? exchange.response : exchange.request;
    if (part === 'headers') {
        const header = message.headers.find(found => found.name.toLowerCase() === path.toLowerCase());
        if (!header) {
            throw new Error(t('The {0} of {1} has no header {2}', which, name, path));
        }
        return header.value;
    }
    const body = message.body ?? '';
    if (path === '*') {
        return body;
    }
    let value: string | undefined;
    if (path.startsWith('$')) {
        try {
            value = jsonPath(JSON.parse(body), path);
        } catch {
            value = undefined;
        }
    } else if (path.startsWith('/')) {
        value = xPath(body, path);
    }
    if (value === undefined) {
        throw new Error(t('{0} finds nothing in the {1} of {2}', path, which, name));
    }
    return value;
}

/** A JSONPath of names and indexes ($.a.b[0], $['a b']) in a parsed JSON value: a string as is, anything else as JSON */
export function jsonPath(value: unknown, path: string): string | undefined {
    const steps = [...path.slice(1).matchAll(/\.([^.[\]]+)|\[\s*(\d+)\s*\]|\[\s*'([^']*)'\s*\]|\[\s*"([^"]*)"\s*\]/g)]
        .map(match => match[1] ?? match[3] ?? match[4] ?? Number(match[2]));
    let current: unknown = value;
    for (const step of steps) {
        if (current === null || typeof current !== 'object' || !(step in (current as Record<string | number, unknown>))) {
            return undefined;
        }
        current = (current as Record<string | number, unknown>)[step];
    }
    return typeof current === 'string' ? current : JSON.stringify(current);
}

interface XmlElement {
    name: string;
    attributes: Record<string, string>;
    children: XmlElement[];
    text: string;
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

/** XML's five named entities and character references, in one pass (`&amp;lt;` stays `&lt;`) */
const decodeEntities = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|quot|apos|amp);/gi, (whole, name: string) => {
    if (name.startsWith('#')) {
        const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
        return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name] ?? whole;
});

function parseXml(xml: string): XmlElement {
    const root: XmlElement = { name: '', attributes: {}, children: [], text: '' };
    const stack = [root];
    const tokens = xml.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/g, '').matchAll(/<(\/?)([^\s/>]+)([^>]*?)(\/?)>|([^<]+)/g);
    for (const [, closing, name, attributes, selfClosing, text] of tokens) {
        const current = stack[stack.length - 1];
        if (text !== undefined) {
            current.text += decodeEntities(text);
        } else if (closing) {
            if (stack.length > 1) stack.pop();
        } else {
            const element: XmlElement = { name, attributes: {}, children: [], text: '' };
            for (const [, key, , value] of (attributes ?? '').matchAll(/([^\s=]+)\s*=\s*(["'])(.*?)\2/g)) {
                element.attributes[key] = decodeEntities(value);
            }
            current.children.push(element);
            if (!selfClosing) stack.push(element);
        }
    }
    return root;
}

/** An XPath of element names, [n] (from 1) and a last @attribute, in an XML text: the element's text or the attribute */
export function xPath(xml: string, path: string): string | undefined {
    let current: XmlElement | undefined = parseXml(xml);
    for (const step of path.split('/').filter(Boolean)) {
        if (!current) {
            return undefined;
        }
        if (step.startsWith('@')) {
            return current.attributes[step.slice(1)];
        }
        if (step === 'text()') {
            break;
        }
        const [, name, index] = /^([^[]+)(?:\[(\d+)\])?$/.exec(step) ?? [];
        current = current.children.filter(child => child.name === name)[Number(index ?? 1) - 1];
    }
    return current?.text.trim();
}

/**
 * The {{variables}} that have no value anywhere: not a file variable defined before them, not in `environmentNames` (any environment's
 * names), no function, no request variable of a request named in the file. Visual Studio warns about these.
 */
export function unknownVariables(text: string, environmentNames: Set<string>): Array<{ name: string; line: number; start: number; end: number }> {
    const parsed = parseHttpFile(text);
    const requestNames = new Set(parsed.requests.flatMap(request => request.name ? [request.name] : []));
    const unknown: Array<{ name: string; line: number; start: number; end: number }> = [];
    text.split(/\r?\n/).forEach((lineText, line) => {
        if (/^\s*(#|\/\/)/.test(lineText)) {
            return;
        }
        for (const match of lineText.matchAll(VARIABLE_REFERENCE)) {
            const name = match[1];
            const reference = REQUEST_VARIABLE.exec(name);
            const known = name.startsWith('$')
                || parsed.variables.some(variable => variable.name === name && variable.line < line)
                || environmentNames.has(name)
                || (reference !== null && requestNames.has(reference[1]));
            if (!known) {
                unknown.push({ name, line, start: match.index ?? 0, end: (match.index ?? 0) + match[0].length });
            }
        }
    });
    return unknown;
}
