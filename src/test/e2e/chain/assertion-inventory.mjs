// The inventory of the old checks' assertions (1.9 plan, section 2 "Old assertion IDs"): every `check(label, ...)` call in
// src/test/e2e/check-*.mjs and in the shared helpers (lib*.mjs, lib/*.mjs, *-lib.mjs, expect.mjs) gets the ID `<check>:<label>`, where <check> is the
// file name without `check-` and `.mjs` (`drag-drop`, `lib-refactor`, `lib/report` for a module of lib/) and <label> is the first argument as written: a string's text, a
// template literal's text between the backticks with its `${...}` kept, any other expression's source; runs of white space become
// one space. A label used again in the same file gets `#2`, `#3`. Calls of a wrapper (a function that passes its parameter on as the
// label of `check`) count as assertions where they are called, not inside the wrapper.
//
// `node assertion-inventory.mjs` (npm run generate:assertions) writes assertions.json next to this file. Entries of check files that no
// longer exist are kept as they were (frozen): the coverage maps (coverage/*.json) must give each of their IDs a target, and
// src/test/unit/build/e2eAssertionCoverage.test.ts fails until they do. Pure: no Playwright, no VS Code.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/** The files whose `check(...)` calls are assertions: the checks and the helpers they share (expect.mjs: verify, checkEventually) */
export const SOURCE = /^(check-.+|lib(-.+)?|.+-lib|expect)\.mjs$/;

/** The check name of a file: `check-drag-drop.mjs` → `drag-drop`, `lib-refactor.mjs` → `lib-refactor`, `lib/report.mjs` → `lib/report` */
export const checkName = file => {
    const name = basename(file, '.mjs').replace(/^check-/, '');
    return /(^|[\\/])lib[\\/][^\\/]+$/.test(file) ? `lib/${name}` : name;
};

/** The files below `e2eDir` whose assertions count, relative to it: the checks and helpers (SOURCE) and the modules of lib/ */
const sourceFiles = e2eDir => [
    ...readdirSync(e2eDir).filter(n => SOURCE.test(n)),
    ...(existsSync(join(e2eDir, 'lib')) ? readdirSync(join(e2eDir, 'lib')).filter(n => n.endsWith('.mjs')).map(n => `lib/${n}`) : []),
].sort();

const parse = (text, file) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const isExported = node => !!node?.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword);

/** A named function the node defines (`function f(...)`, `const f = (...) => ...`), or undefined */
function functionOf(node) {
    if (ts.isFunctionDeclaration(node) && node.name) return { name: node.name.text, fn: node, exported: isExported(node) };
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer
        && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
        return { name: node.name.text, fn: node.initializer, exported: isExported(node.parent?.parent) };
    }
    return undefined;
}

/** A call's callee names: `check(...)` → [check]; `(cond ? checkA : check)(...)` → both */
function callees(expression) {
    let e = expression;
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    if (ts.isIdentifier(e)) return [e.text];
    if (ts.isConditionalExpression(e)) return [...callees(e.whenTrue), ...callees(e.whenFalse)];
    return [];
}

/** The call passes a parameter of `owner` on as its label */
const forwards = (call, owner) => !!owner && ts.isIdentifier(call.arguments[0])
    && owner.fn.parameters.some(p => ts.isIdentifier(p.name) && p.name.text === call.arguments[0].text);

/** Walks the source with the innermost named function that encloses each node */
function walk(source, visit) {
    const go = (node, owner) => {
        visit(node, owner);
        const own = functionOf(node) ?? owner;
        ts.forEachChild(node, child => go(child, own));
    };
    go(source, undefined);
}

/** The wrappers a module defines (functions that pass a parameter on as the label of `check`): { local, exported } name sets */
export function wrappers(text, file = 'check.mjs') {
    const local = new Set();
    const exported = new Set();
    walk(parse(text, file), (node, owner) => {
        if (ts.isCallExpression(node) && node.arguments.length && callees(node.expression).includes('check') && forwards(node, owner)) {
            local.add(owner.name);
            if (owner.exported) exported.add(owner.name);
        }
    });
    return { local, exported };
}

/** The label of a call's first argument as written (see the header) */
function labelOf(node, source) {
    const text = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text
        : ts.isTemplateExpression(node) ? node.getText(source).slice(1, -1)
        : node.getText(source);
    return text.replace(/\s+/g, ' ').trim();
}

/**
 * A module's assertions in source order: the `check(...)` calls and the calls of wrappers (its own and `shared`, the exported ones of
 * the helper modules). `dynamic`: the label is not a plain string (a template with `${...}`, a ternary, a variable).
 */
export function labels(text, file = 'check.mjs', shared = new Set()) {
    const source = parse(text, file);
    const mine = wrappers(text, file).local;
    const asserting = new Set(['check', ...shared, ...mine]);
    const found = [];
    walk(source, (node, owner) => {
        if (!ts.isCallExpression(node) || !node.arguments.length || !callees(node.expression).some(name => asserting.has(name))) return;
        if (owner && mine.has(owner.name) && forwards(node, owner)) return; // the wrapper's own check(name): counted where it is called
        const arg = node.arguments[0];
        found.push({
            label: labelOf(arg, source),
            dynamic: !(ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)),
            line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
            // where the call is (port.mjs rewrites it): the call, its callee and its label argument as source offsets; `direct`: a
            // plain check(...) call (not a wrapper's)
            start: node.getStart(source), end: node.end, calleeStart: node.expression.getStart(source), argEnd: arg.end,
            callee: node.expression.getText(source), direct: ts.isIdentifier(node.expression) && node.expression.text === 'check',
        });
    });
    return found;
}

/** The IDs of a module's assertions: `<check>:<label>`, repeats numbered `#2`, `#3` */
export function idsOf(text, file, shared = new Set()) {
    const name = checkName(file);
    const seen = new Map();
    return labels(text, file, shared).map(({ label }) => {
        const n = (seen.get(label) ?? 0) + 1;
        seen.set(label, n);
        return `${name}:${label}${n > 1 ? `#${n}` : ''}`;
    });
}

/** The wrappers the helper modules below `e2eDir` export (they count as assertions where a check calls them) */
export function sharedWrappers(e2eDir) {
    return new Set(sourceFiles(e2eDir).flatMap(entry => [...wrappers(readFileSync(join(e2eDir, entry), 'utf8'), entry).exported]));
}

/** The check and helper files below `e2eDir` that have at least one assertion: { name: { file, ids } }, `file` relative to `repoRoot` */
export function scan(e2eDir, repoRoot) {
    const texts = sourceFiles(e2eDir).map(entry => [entry, readFileSync(join(e2eDir, entry), 'utf8')]);
    const shared = new Set(texts.flatMap(([entry, text]) => [...wrappers(text, entry).exported]));
    const result = {};
    for (const [entry, text] of texts) {
        const ids = idsOf(text, entry, shared);
        if (ids.length) result[checkName(entry)] = { file: relative(repoRoot, join(e2eDir, entry)).split('\\').join('/'), ids };
    }
    return result;
}

/** The inventory to write: the current files' IDs, plus the frozen entries (from `previous`) of files that no longer exist */
export function inventory(e2eDir, repoRoot, previous = { checks: {} }) {
    const current = scan(e2eDir, repoRoot);
    const checks = { ...current };
    for (const [name, entry] of Object.entries(previous.checks ?? {})) {
        if (!(name in current) && !existsSync(join(repoRoot, entry.file))) checks[name] = entry;
    }
    return {
        about: 'Generated by npm run generate:assertions (src/test/e2e/chain/assertion-inventory.mjs); entries of deleted checks are kept. See coverage/README.md.',
        checks: Object.fromEntries(Object.keys(checks).sort().map(name => [name, checks[name]])),
    };
}

export const format = data => `${JSON.stringify(data, null, 2)}\n`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const chainDir = fileURLToPath(new URL('.', import.meta.url));
    const e2eDir = resolve(chainDir, '..');
    const repoRoot = resolve(e2eDir, '../../..');
    const out = join(chainDir, 'assertions.json');
    const previous = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : { checks: {} };
    const data = inventory(e2eDir, repoRoot, previous);
    writeFileSync(out, format(data));
    const count = Object.values(data.checks).reduce((n, entry) => n + entry.ids.length, 0);
    console.log(`${count} assertion IDs in ${Object.keys(data.checks).length} files → ${relative(repoRoot, out)}`);
}
