// Makes every function async that contains an `await` without being async (after require() became `await import()`).
// Usage: node make-async.cjs <file>...   (run from the repository root, uses its typescript)
const fs = require('fs');
const ts = require(require.resolve('typescript', { paths: [process.cwd()] }));

for (const file of process.argv.slice(2)) {
    const text = fs.readFileSync(file, 'utf8');
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const inserts = new Set();
    const isFunction = node => ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node);
    const visit = node => {
        if (ts.isAwaitExpression(node)) {
            let fn = node.parent;
            while (fn && !isFunction(fn)) fn = fn.parent;
            if (fn && !(fn.modifiers || []).some(m => m.kind === ts.SyntaxKind.AsyncKeyword)) {
                // after leading modifiers such as `export`
                const mods = (fn.modifiers || []).filter(m => m.kind !== ts.SyntaxKind.AsyncKeyword);
                const at = mods.length ? mods[mods.length - 1].getEnd() + 1 : fn.getStart(source);
                inserts.add(at);
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    if (!inserts.size) continue;
    let out = text;
    for (const at of [...inserts].sort((a, b) => b - a)) out = out.slice(0, at) + 'async ' + out.slice(at);
    fs.writeFileSync(file, out);
    console.log(file, inserts.size);
}
