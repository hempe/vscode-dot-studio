// Rewrites scripts/ci/test-durations.json (the running time of the slow test files, which testShards.js uses to split CI's
// shards evenly) from Vitest's JSON results: `npx vitest run --reporter=json --outputFile=vitest.json`, then
// `node scripts/ci/test-durations.js vitest.json` (or several results, e.g. one per shard).
// Only files of a second or more are kept, rounded to a tenth: the rest count as testShards' SMALL_FILE.
const fs = require('fs');
const path = require('path');

const inputs = process.argv.slice(2);
if (!inputs.length) {
    console.error('Usage: node scripts/ci/test-durations.js <vitest --reporter=json result>...');
    process.exit(1);
}
const root = path.resolve(__dirname, '..', '..');
const suites = inputs.flatMap(input => JSON.parse(fs.readFileSync(input, 'utf8')).testResults);
const files = {};
for (const suite of suites) {
    const seconds = Math.round((suite.endTime - suite.startTime) / 100) / 10;
    if (seconds >= 1) {
        files[path.relative(root, suite.name).split(path.sep).join('/')] = seconds;
    }
}
const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
const output = path.join(__dirname, 'test-durations.json');
fs.writeFileSync(output, JSON.stringify({
    $comment: 'Seconds per test file (files of 1 s or more) for the balanced CI shards of scripts/ci/testShards.js; rewrite with node scripts/ci/test-durations.js vitest.json',
    files: sorted,
}, null, 2) + '\n');
console.log(`${Object.keys(sorted).length} files written to ${output}`);
