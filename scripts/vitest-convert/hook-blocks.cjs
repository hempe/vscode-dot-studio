// beforeEach(() => expr) -> beforeEach(() => { expr; }): Vitest calls a function that a beforeEach/beforeAll returns as its
// cleanup (Jest ignored the value), so a hook returning a mock (mockClear(), mockResolvedValue(...)) called that mock later.
// Usage: node hook-blocks.cjs <file>...
const fs = require('fs');
const ts = require(require.resolve('typescript', { paths: [process.cwd()] }));
const HOOKS = new Set(['beforeEach', 'beforeAll', 'afterEach', 'afterAll']);

for (const file of process.argv.slice(2)) {
    const text = fs.readFileSync(file, 'utf8');
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const edits = [];
    const visit = node => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && HOOKS.has(node.expression.text)) {
            const fn = node.arguments[0];
            if (fn && ts.isArrowFunction(fn) && !ts.isBlock(fn.body)) {
                let body = fn.body;
                while (ts.isParenthesizedExpression(body)) body = body.expression;
                edits.push({ start: fn.body.getStart(source), end: fn.body.getEnd(), text: `{ ${body.getText(source)}; }` });
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    if (!edits.length) continue;
    let out = text;
    for (const edit of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
    fs.writeFileSync(file, out);
    console.log(file, edits.length);
}
