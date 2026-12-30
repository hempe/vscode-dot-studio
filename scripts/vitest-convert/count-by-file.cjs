// Per test file: Jest's and Vitest's number of tests (passed/skipped/failed), the files where they differ. Usage: node count-by-file.cjs jest.json vitest.json
const load = f => { const m = new Map(); for (const s of require(f).testResults) { const k = s.name.slice(s.name.indexOf('/src/') + 1); const c = { passed: 0, skipped: 0, failed: 0 }; for (const a of s.assertionResults) c[a.status === 'passed' ? 'passed' : a.status === 'failed' ? 'failed' : 'skipped']++; m.set(k, c); } return m; };
const j = load(require('path').resolve(process.argv[2])), v = load(require('path').resolve(process.argv[3]));
const sum = m => [...m.values()].reduce((a, c) => ({ passed: a.passed + c.passed, skipped: a.skipped + c.skipped, failed: a.failed + c.failed }), { passed: 0, skipped: 0, failed: 0 });
console.log('jest', j.size, 'files', sum(j), ' vitest', v.size, 'files', sum(v));
for (const k of new Set([...j.keys(), ...v.keys()])) { const a = JSON.stringify(j.get(k)), b = JSON.stringify(v.get(k)); if (a !== b) console.log(k, 'jest', a, 'vitest', b); }
