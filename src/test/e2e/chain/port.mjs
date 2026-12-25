// Lift and shift of an old check into the chain (the migration plan, section 3): writes a SKELETON chapter module and its coverage
// entries. The skeleton is not runnable as it is: it is the fallback that keeps the schedule, the agent finishes it by hand. What it does:
//
// - one step per `part(name, fn)` of the check (lib/report.mjs), in source order, with the part's code as the step's `run`; what is
//   outside the parts (the workspace, launch(), code between the parts) becomes the first step when it has assertions of its own, and
//   is always copied into the module's header as // comments (the setup the step or a fixture must take over);
// - every `check(label, ok, detail)` becomes `ctx.record('<slug>', ok, detail)`, and the step declares `expect: recorded([...])`;
//   a wrapper's call (checkEventually, verify, a helper's own check function) is left as it is with a TODO comment naming its slug;
// - the coverage entries: every ID of the check exactly as assertions.json has it (assertion-inventory.mjs's rules: `#2` repeats,
//   wrapper calls) → `step:<step>/<slug>`. A label with `${...}` (a loop, a ternary) is one ID and one slug: ctx.record ANDs every call
//   of a slug, so a loop over .slnx and .sln records one result; the TODO list on stderr names them (the target must cover every value).
//
//   npm run chain:port -- check-x.mjs --chapter <2 | S-name> --first <n> [--from <fixture | checkpoint-N>] [--out <file>] [--coverage <file>]
//
// --first: the number of the first step (a guest part takes its reserved range, e.g. 200 for 2.200); --from: the chapter's start
// (default: contoso); --out: the module's file (default: stdout); --coverage: a coverage JSON the entries are merged into (keys already
// there are kept, never overwritten; default: printed to stderr). Pure parts (portCheck) for src/test/unit/e2e/chainPort.test.ts.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { checkName, idsOf, labels, sharedWrappers } from './assertion-inventory.mjs';

const RESERVED = new Set(['run', 'pose', 'capture']);

/** A slug of a label: lower case, a-z0-9 and dashes, at most six words; `${...}` left out */
export function slugOf(label) {
    const words = String(label).replace(/\$\{[^}]*\}/g, ' ').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
    let slug = words.slice(0, 6).join('-') || 'assertion';
    if (RESERVED.has(slug)) slug = `${slug}-check`;
    return slug;
}

/** The `part(name, fn)` calls of the source that are inside no other part: [{ name, start, end, body: { start, end } | null, expression }] */
function partsOf(text, file) {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const found = [];
    const visit = node => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'part' && node.arguments.length >= 2) {
            const [label, fn] = node.arguments;
            const name = ts.isStringLiteral(label) || ts.isNoSubstitutionTemplateLiteral(label) ? label.text
                : ts.isTemplateExpression(label) ? label.getText(source).slice(1, -1) : label.getText(source);
            let body = null;
            let expression = null;
            if ((ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isBlock(fn.body)) body = { start: fn.body.getStart(source) + 1, end: fn.body.end - 1 };
            else if (ts.isArrowFunction(fn)) expression = { start: fn.body.getStart(source), end: fn.body.end };
            found.push({ name: name.replace(/\s+/g, ' ').trim(), start: node.getStart(source), end: node.end, fnStart: fn.getStart(source), fnEnd: fn.end, body, expression });
            return; // a part inside a part stays in its parent's step
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    const imports = source.statements.filter(s => ts.isImportDeclaration(s)).map(s => ({ start: s.getStart(source), end: s.end, text: s.getText(source) }));
    return { parts: found, imports };
}

/** `text` between start and end with the edits ({ start, end, text }) inside that range applied */
function sliceWith(text, start, end, edits) {
    let out = '';
    let at = start;
    for (const edit of edits.filter(e => e.start >= start && e.end <= end).sort((a, b) => a.start - b.start)) {
        if (edit.start < at) continue; // inside an edit already made (a check call in a part's function that the rest leaves out)
        out += text.slice(at, edit.start) + edit.text;
        at = edit.end;
    }
    return out + text.slice(at, end);
}

/** Re-indents a block of code to `indent` (its smallest indentation removed first) */
function indentBlock(code, indent) {
    const lines = code.replace(/^\s*\n/, '').replace(/\s+$/, '').replace(/\n[ \t]*(\n[ \t]*)+\n/g, '\n\n').split('\n');
    const min = Math.min(...lines.filter(l => l.trim()).map(l => /^ */.exec(l)[0].length));
    return lines.map(l => (l.trim() ? indent + l.slice(Number.isFinite(min) ? min : 0) : '')).join('\n');
}

const quote = value => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/**
 * The skeleton of a check: { module, coverage, todo, steps: [{ id, title, slugs }] }. `text`: the check's source; `file`: its name
 * (check-x.mjs); `chapter`: 2 or 'S-name'; `first`: the first step's number; `shared`: the wrappers the helpers export
 * (assertion-inventory.mjs sharedWrappers); `minutes`: the check's budget (budgets.json), spread over the steps.
 */
export function portCheck(text, { file, chapter, first = 1, from = 'contoso', shared = new Set(), minutes = 10 }) {
    const name = checkName(file);
    const calls = labels(text, file, shared);
    const ids = idsOf(text, file, shared);
    const { parts, imports } = partsOf(text, file);
    const todo = [];

    // the sections: what is outside the parts (only when it asserts something), then each part
    const inPart = call => parts.findIndex(p => call.start >= p.start && call.end <= p.end);
    const outside = calls.filter(c => inPart(c) < 0);
    const sections = [
        ...(outside.length || !parts.length ? [{ title: parts.length ? `${name}: setup and what is outside the parts` : name, outer: true }] : []),
        ...parts.map((p, i) => ({ title: p.name, part: i })),
    ];
    const stepIds = sections.map((_, i) => `${chapter}.${first + i}`);
    const sectionOf = call => { const p = inPart(call); return p < 0 ? 0 : sections.findIndex(s => s.part === p); };

    // a slug per call, unique within its step; the rewrites of the calls
    const edits = [];
    const used = sections.map(() => new Set());
    const slugs = sections.map(() => []);
    const coverage = {};
    calls.forEach((call, i) => {
        const s = sectionOf(call);
        let slug = slugOf(call.label);
        for (let n = 2; used[s].has(slug); n++) slug = `${slugOf(call.label)}-${n}`;
        used[s].add(slug);
        slugs[s].push(slug);
        coverage[ids[i]] = `step:${stepIds[s]}/${slug}`;
        if (call.direct) {
            edits.push({ start: call.calleeStart, end: call.argEnd, text: `ctx.record(${quote(slug)}` });
        } else {
            edits.push({ start: call.start, end: call.start, text: `/* TODO chain:port: record ${quote(slug)} (wrapper ${call.callee}) */ ` });
            todo.push(`${ids[i]}: a call of the wrapper ${call.callee} (line ${call.line}): make it record ${stepIds[s]}/${slug} (ctx.record), or map the ID by hand`);
        }
        if (call.dynamic) todo.push(`${ids[i]}: the label is not plain text (line ${call.line}): one slug ${stepIds[s]}/${slug} for every value; check that the step covers each value (a list of targets where one step is not enough)`);
    });
    // a part's own function: moved into its step, left empty where the rest of the file keeps it
    for (const [i, p] of parts.entries()) edits.push({ start: p.fnStart, end: p.fnEnd, text: `async () => { /* → step ${stepIds[sections.findIndex(s => s.part === i)]} */ }` });
    for (const imp of imports) edits.push({ start: imp.start, end: imp.end, text: '' });

    // the rest of the file (without the parts' code): the setup, kept as comments
    const rest = sliceWith(text, 0, text.length, edits.filter(e => !calls.some(c => e.start === c.calleeStart || e.start === c.start)));
    const restRewritten = sliceWith(text, 0, text.length, edits);
    const budget = Math.max(30, Math.round((minutes * 60) / Math.max(1, sections.length)));

    const stepCode = sections.map((section, s) => {
        let code;
        if (section.outer) code = restRewritten;
        else {
            const p = parts[section.part];
            const inner = p.body ? sliceWith(text, p.body.start, p.body.end, edits) : `await (${sliceWith(text, p.expression.start, p.expression.end, edits)});`;
            code = inner;
        }
        return `        {
            id: ${quote(stepIds[s])}, title: ${quote(section.title)}, budget: ${budget},
            tour: { do: 'TODO what the user does', expect: 'TODO what the user sees' },
            run: async ctx => {
${indentBlock(code, '                ')}
            },
            expect: recorded([${slugs[s].map(quote).join(', ')}]),
        },`;
    }).join('\n');

    const header = [
        `// Skeleton written by \`npm run chain:port -- ${basename(file)}\` (lift and shift of src/test/e2e/${basename(file)}). NOT RUNNABLE AS IT IS:`,
        '// the fallback that keeps the migration on schedule; finish it by hand (chain/README.md, "Writing a chapter"):',
        '// - the check\'s imports are gone: reach lib.mjs through ctx.L (ctx.L.rowByName...), the window through ctx.win, the Solution',
        '//   Explorer through await ctx.tree(), workspace paths through ctx.at(...); a chapter imports neither lib.mjs nor Playwright at the top;',
        '// - the setup below (prepareWorkspace, launch, the closing finally) goes: the chapter\'s `from` (a fixture) and `launch` take it over,',
        '//   or a setup step; the variables it defined (ws, app, win, tree) are ctx\'s or ctx.state\'s now;',
        '// - fixed sleeps become ctx.waitFor / ctx.file (noFixedWaits); every TODO below; the tour text of each step;',
        '// - the coverage entries (`--coverage`) point at these steps: run `npm run chain:status -- --check ' + name + '` after a run.',
        '//',
        `// The check's imports were: ${imports.map(i => i.text.replace(/\s+/g, ' ')).join(' ') || '(none)'}`,
        '//',
        '// The check outside its parts (its setup; the parts are the steps below):',
        ...indentBlock(rest, '').replace(/\n{3,}/g, '\n\n').split('\n').map(l => `//   ${l}`.trimEnd()),
    ];
    if (todo.length) header.push('//', '// TODO:', ...todo.map(t => `// - ${t}`));
    const chapterId = /^\d+$/.test(String(chapter)) ? Number(chapter) : quote(chapter);
    const module = `${header.join('\n')}
import { recorded } from '../steps-lib.mjs';

export default {
    id: ${chapterId}, title: ${quote(`TODO the title (ported from ${basename(file)})`)},
    from: ${quote(from)},
    leaves: 'TODO what the next chapter may rely on',
    steps: [
${stepCode}
    ],
};
`;
    return { module, coverage, todo, steps: sections.map((s, i) => ({ id: stepIds[i], title: s.title, slugs: slugs[i] })) };
}

/** `entries` merged into the coverage JSON text `existing` (keys already there are kept): { json, added, kept } */
export function mergeCoverage(existing, entries) {
    const map = existing ? JSON.parse(existing) : {};
    const added = [];
    const kept = [];
    for (const [id, target] of Object.entries(entries)) {
        if (id in map) kept.push(id);
        else { map[id] = target; added.push(id); }
    }
    return { json: `${JSON.stringify(map, null, 2)}\n`, added, kept };
}

/** The command line */
export function parseArgs(argv) {
    const args = { check: undefined, chapter: undefined, first: 1, from: 'contoso', out: undefined, coverage: undefined };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const value = () => { if (!argv[i + 1]) throw new Error(`${a} needs a value`); return argv[++i]; };
        if (a === '--chapter') args.chapter = value();
        else if (a === '--first') args.first = Number(value());
        else if (a === '--from') args.from = value();
        else if (a === '--out') args.out = value();
        else if (a === '--coverage') args.coverage = value();
        else if (!a.startsWith('--') && !args.check) args.check = a;
        else throw new Error(`unknown argument ${a}`);
    }
    if (!args.check || !args.chapter) throw new Error('usage: npm run chain:port -- check-x.mjs --chapter <2 | S-name> --first <n> [--from <fixture>] [--out <file>] [--coverage <file>]');
    if (!/^(\d+|S-[a-z0-9]+(-[a-z0-9]+)*)$/.test(args.chapter)) throw new Error(`--chapter ${args.chapter}: a chapter number or S-<name>`);
    if (!(Number.isInteger(args.first) && args.first > 0)) throw new Error('--first: a whole number from 1');
    return args;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const chainDir = fileURLToPath(new URL('.', import.meta.url));
    const e2eDir = resolve(chainDir, '..');
    let args;
    try { args = parseArgs(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exit(2); }
    const path = existsSync(args.check) ? resolve(args.check) : join(e2eDir, basename(args.check));
    if (!existsSync(path)) { console.error(`no check ${args.check} (looked in ${e2eDir})`); process.exit(2); }
    const budgets = JSON.parse(readFileSync(join(e2eDir, 'budgets.json'), 'utf8'));
    const minutes = budgets[basename(path)] ?? budgets.default ?? 10;
    const result = portCheck(readFileSync(path, 'utf8'), { file: basename(path), chapter: args.chapter, first: args.first, from: args.from, shared: sharedWrappers(e2eDir), minutes });
    if (args.out) { writeFileSync(args.out, result.module); console.error(`module: ${args.out} (${result.steps.length} step(s): ${result.steps.map(s => s.id).join(', ')})`); }
    else process.stdout.write(result.module);
    if (args.coverage) {
        const merged = mergeCoverage(existsSync(args.coverage) ? readFileSync(args.coverage, 'utf8') : '', result.coverage);
        writeFileSync(args.coverage, merged.json);
        console.error(`coverage: ${args.coverage}: ${merged.added.length} added${merged.kept.length ? `, ${merged.kept.length} kept as they were: ${merged.kept.join(', ')}` : ''}`);
    } else console.error(`coverage entries:\n${JSON.stringify(result.coverage, null, 2)}`);
    if (result.todo.length) console.error(`TODO (${result.todo.length}):\n${result.todo.map(t => `  ${t}`).join('\n')}`);
}
