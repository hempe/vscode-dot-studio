// The API endpoints of a C# source file, found in its text (no compiler): minimal APIs (`app.MapGet("/x", …)`, with the prefixes of
// `MapGroup` in variables and chains) and controllers (`[Route]` on the class with [controller] and [action], `[HttpGet("…")]`,
// `[AcceptVerbs]`, `~/` routes). What Visual Studio's Endpoints Explorer finds statically in the common cases; routes built from
// constants or groups handed to other methods are not found. No vscode here (unit-tested).

export interface ScannedEndpoint {
    method: string;
    route: string;
    /** Zero-based line of the Map call or of the action's name */
    line: number;
}

/** The text with its comments blanked (newlines kept), strings and every offset as they were */
export function maskComments(source: string): string {
    let result = '';
    let i = 0;
    const blank = (text: string) => text.replace(/[^\n]/g, ' ');
    while (i < source.length) {
        const two = source.slice(i, i + 2);
        if (two === '//') {
            const end = source.indexOf('\n', i);
            const stop = end < 0 ? source.length : end;
            result += blank(source.slice(i, stop));
            i = stop;
        } else if (two === '/*') {
            const end = source.indexOf('*/', i + 2);
            const stop = end < 0 ? source.length : end + 2;
            result += blank(source.slice(i, stop));
            i = stop;
        } else if (source[i] === '"' || source[i] === "'") {
            const stop = stringEnd(source, i);
            result += source.slice(i, stop);
            i = stop;
        } else {
            result += source[i++];
        }
    }
    return result;
}

/** The offset after the string or char literal at `start`; verbatim (@"…""…") and raw ("""…""") strings included */
function stringEnd(source: string, start: number): number {
    const quote = source[start];
    if (quote === '"' && source.startsWith('"""', start)) {
        const end = source.indexOf('"""', start + 3);
        return end < 0 ? source.length : end + 3;
    }
    const verbatim = quote === '"' && /[@$]{1,2}$/.test(source.slice(Math.max(0, start - 2), start)) && source.slice(Math.max(0, start - 2), start).includes('@');
    for (let i = start + 1; i < source.length; i++) {
        if (verbatim) {
            if (source[i] === '"') {
                if (source[i + 1] === '"') { i++; continue; }
                return i + 1;
            }
        } else if (source[i] === '\\') {
            i++;
        } else if (source[i] === quote || source[i] === '\n') {
            return i + 1;
        }
    }
    return source.length;
}

const lineAt = (text: string, offset: number) => text.slice(0, offset).split('\n').length - 1;

/** A prefix joined with a route the way ASP.NET Core combines route patterns */
function joinRoute(prefix: string, route: string): string {
    const left = prefix.replace(/\/+$/, '');
    const right = route.replace(/^\/+/, '');
    if (!right) {
        // "/todos" and "/" are "/todos/", "/todos" and "" are "/todos"
        return route ? `${left}/` : left || '/';
    }
    return `${left}/${right}`;
}

const STRING = String.raw`@?"([^"]*)"`;
/** An attribute section: [ … ] with strings that may hold brackets ([Route("api/[controller]")]) and one level of brackets (typeof(Item[]), new[] { … }) */
const ATTRIBUTE = String.raw`\[(?:[^\[\]"]|"[^"]*"|\[(?:[^\[\]"]|"[^"]*")*\])*\]`;

// ---- minimal APIs ----

/** Splits `a.B(…).C(…)` at its top-level dots */
function chainSegments(expression: string): string[] {
    const segments: string[] = [];
    let depth = 0;
    let current = '';
    for (let i = 0; i < expression.length; i++) {
        const c = expression[i];
        if (c === '"') {
            const end = stringEnd(expression, i);
            current += expression.slice(i, end);
            i = end - 1;
            continue;
        }
        if (c === '(' || c === '[' || c === '{') depth++;
        if (c === ')' || c === ']' || c === '}') depth--;
        if (c === '.' && depth === 0) {
            segments.push(current.trim());
            current = '';
        } else {
            current += c;
        }
    }
    segments.push(current.trim());
    return segments;
}

/** The route prefix of a receiver chain: the group variable it starts with and the MapGroup calls in it */
function prefixOf(expression: string, groups: Map<string, string>): string {
    const [first, ...rest] = chainSegments(expression);
    let prefix = groups.get(first) ?? '';
    for (const segment of rest) {
        const group = new RegExp(`^MapGroup\\s*\\(\\s*${STRING}`).exec(segment);
        if (group) {
            prefix = joinRoute(prefix, group[1]);
        }
    }
    return prefix;
}

/** The receiver expression that ends right before `dot` (identifiers, dots, balanced parentheses) */
function receiverBefore(text: string, dot: number): string {
    let i = dot - 1;
    while (i >= 0) {
        const c = text[i];
        if (/\s/.test(c)) {
            // whitespace only inside a chain: before a dot or after one
            let j = i;
            while (j >= 0 && /\s/.test(text[j])) j--;
            if (text[j] === '.' || text[i + 1] === '.') { i = j; continue; }
            break;
        }
        if (c === ')' || c === ']') {
            let depth = 0;
            for (; i >= 0; i--) {
                if (text[i] === ')' || text[i] === ']') depth++;
                else if (text[i] === '(' || text[i] === '[') { depth--; if (depth === 0) break; }
            }
            i--;
            continue;
        }
        if (/[\w.]/.test(c)) {
            i--;
            continue;
        }
        break;
    }
    return text.slice(i + 1, dot).trim();
}

function minimalApis(text: string): ScannedEndpoint[] {
    const groups = new Map<string, string>();
    const events: Array<{ offset: number; run: () => void }> = [];
    for (const match of text.matchAll(/\b(?:var|RouteGroupBuilder|IEndpointRouteBuilder)\s+(\w+)\s*=\s*([^;]*?\bMapGroup\s*\([^;]*);/g)) {
        events.push({ offset: match.index ?? 0, run: () => groups.set(match[1], prefixOf(match[2], groups)) });
    }
    const endpoints: ScannedEndpoint[] = [];
    for (const match of text.matchAll(new RegExp(`\\.\\s*Map(Get|Post|Put|Delete|Patch)\\s*\\(\\s*${STRING}`, 'g'))) {
        const offset = match.index ?? 0;
        events.push({
            offset,
            run: () => endpoints.push({
                method: match[1].toUpperCase(),
                route: joinRoute(prefixOf(receiverBefore(text, offset), groups), match[2]),
                line: lineAt(text, offset),
            }),
        });
    }
    // In source order: a group variable is known from its declaration on
    events.sort((a, b) => a.offset - b.offset).forEach(event => event.run());
    return endpoints;
}

// ---- controllers ----

interface Attribute {
    name: string;
    args: string;
}

function attributesOf(block: string): Attribute[] {
    const attributes: Attribute[] = [];
    for (const section of block.matchAll(new RegExp(ATTRIBUTE, 'g'))) {
        for (const item of section[0].slice(1, -1).matchAll(/(\w+)\s*(?:\(((?:[^()"]|"[^"]*")*)\))?/g)) {
            attributes.push({ name: item[1].replace(/Attribute$/, ''), args: item[2] ?? '' });
        }
    }
    return attributes;
}

/** The first string argument, or the one named Template/Route */
function templateOf(args: string): string | undefined {
    const named = new RegExp(`\\b(?:template|Template|Route)\\s*[:=]\\s*${STRING}`).exec(args);
    if (named) {
        return named[1];
    }
    const first = new RegExp(`^\\s*${STRING}`).exec(args);
    return first?.[1];
}

const VERBS = ['Get', 'Post', 'Put', 'Delete', 'Patch', 'Head', 'Options'];

function controllers(text: string): ScannedEndpoint[] {
    const endpoints: ScannedEndpoint[] = [];
    for (const match of text.matchAll(new RegExp(String.raw`((?:${ATTRIBUTE}\s*)*)(?:(?:public|internal|sealed|partial|abstract)\s+)*class\s+(\w+)[^{;]*\{`, 'g'))) {
        const [whole, attributeBlock, className] = match;
        const classAttributes = attributesOf(attributeBlock);
        const isController = /Controller$/.test(className) || classAttributes.some(attribute => attribute.name === 'ApiController');
        if (!isController || /\babstract\s+class/.test(whole)) {
            continue;
        }
        const bodyStart = (match.index ?? 0) + whole.length;
        let depth = 1;
        let bodyEnd = bodyStart;
        for (; bodyEnd < text.length && depth > 0; bodyEnd++) {
            if (text[bodyEnd] === '"') { bodyEnd = stringEnd(text, bodyEnd) - 1; continue; }
            if (text[bodyEnd] === '{') depth++;
            if (text[bodyEnd] === '}') depth--;
        }
        const body = text.slice(bodyStart, bodyEnd);
        const controllerName = className.replace(/Controller$/, '');
        const classRoutes = classAttributes.filter(attribute => attribute.name === 'Route').map(attribute => templateOf(attribute.args) ?? '');
        for (const action of body.matchAll(new RegExp(String.raw`((?:${ATTRIBUTE}\s*)+)public\s+(?:(?:async|virtual|override|static|new)\s+)*[\w<>[\],.?\s]+?\s(\w+)\s*\(`, 'g'))) {
            const [, actionAttributeBlock, actionName] = action;
            const attributes = attributesOf(actionAttributeBlock);
            if (attributes.some(attribute => attribute.name === 'NonAction')) {
                continue;
            }
            const actionRoutes = attributes.filter(attribute => attribute.name === 'Route').map(attribute => templateOf(attribute.args) ?? '');
            const verbs: Array<{ method: string; template?: string }> = [];
            for (const attribute of attributes) {
                const verb = /^Http(\w+)$/.exec(attribute.name);
                if (verb && VERBS.includes(verb[1])) {
                    verbs.push({ method: verb[1].toUpperCase(), template: templateOf(attribute.args) });
                } else if (attribute.name === 'AcceptVerbs') {
                    const template = templateOf(attribute.args.replace(new RegExp(`^(\\s*${STRING}\\s*,)+`), ''));
                    const named = /Route\s*=/.test(attribute.args) ? template : undefined;
                    for (const method of attribute.args.matchAll(/"([A-Za-z]+)"/g)) {
                        if (VERBS.some(known => known.toUpperCase() === method[1].toUpperCase())) {
                            verbs.push({ method: method[1].toUpperCase(), template: named });
                        }
                    }
                }
            }
            const nameOffset = bodyStart + (action.index ?? 0) + action[0].lastIndexOf(actionName);
            for (const verb of verbs) {
                const templates = verb.template !== undefined ? [verb.template] : actionRoutes.length ? actionRoutes : [undefined];
                for (const template of templates) {
                    const absolute = template !== undefined && /^~?\//.test(template);
                    const routes = absolute
                        ? [template!.replace(/^~/, '')]
                        : classRoutes.length
                            ? classRoutes.map(prefix => joinRoute(prefix.startsWith('/') ? prefix : `/${prefix}`, template ?? ''))
                            : template !== undefined ? [joinRoute('', template)] : [];
                    for (const route of routes) {
                        endpoints.push({
                            method: verb.method,
                            route: route.replace(/\[controller\]/gi, controllerName).replace(/\[action\]/gi, actionName),
                            line: lineAt(text, nameOffset),
                        });
                    }
                }
            }
        }
    }
    return endpoints;
}

/** A file in a project's build output (bin, obj): its changes are the build's, not the code's */
export function isBuildOutput(fsPath: string): boolean {
    return /[\\/](bin|obj)[\\/]/i.test(fsPath);
}

export function scanEndpoints(source: string): ScannedEndpoint[] {
    const text = maskComments(source);
    return [...minimalApis(text), ...controllers(text)];
}
