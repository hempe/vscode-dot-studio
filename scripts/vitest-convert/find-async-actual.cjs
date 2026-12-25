// Lists `await vi.importActual/importMock(...)` (from jest.requireActual/requireMock) whose function is not a vi.mock factory: the
// codemod made that function async, which changes what a mocked function returns (a promise). Usage: node find-async-actual.cjs <file>...
const fs = require('fs');
const ts = require(require.resolve('typescript', { paths: [process.cwd()] }));
for (const file of process.argv.slice(2)) {
    const text = fs.readFileSync(file, 'utf8');
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const isFn = n => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n);
    const visit = node => {
        if (ts.isAwaitExpression(node) && /vi\.(importActual|importMock)/.test(node.expression.getText(source).slice(0, 60))) {
            let fn = node.parent;
            while (fn && !isFn(fn)) fn = fn.parent;
            const call = fn && fn.parent;
            const isFactory = call && ts.isCallExpression(call) && /^vi\.(mock|doMock)$/.test(call.expression.getText(source));
            const isTest = call && ts.isCallExpression(call) && /^(it|test|beforeEach|beforeAll|afterEach|afterAll)\b/.test(call.expression.getText(source));
            if (fn && !isFactory && !isTest) {
                const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
                console.log(`${file}:${line + 1}: ${text.split('\n')[line].trim().slice(0, 140)}`);
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
}
