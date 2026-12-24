// Rewrites scripts/ci/jest-durations.json (the running time of the slow jest files, which jestSequencer.js uses to split CI's
// shards evenly) from jest results: `npx jest --json --outputFile=jest.json`, then `node scripts/ci/jest-durations.js jest.json`
// (or several results, e.g. one per shard).
// Only files of a second or more are kept, rounded to a tenth: the rest count as jestSequencer's SMALL_FILE.
const fs = require('fs');
const path = require('path');

const inputs = process.argv.slice(2);
if (!inputs.length) {
    console.error('Usage: node scripts/ci/jest-durations.js <jest --json result>...');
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
const output = path.join(__dirname, 'jest-durations.json');
fs.writeFileSync(output, JSON.stringify({
    $comment: 'Seconds per jest test file (files of 1 s or more) for the balanced CI shards of scripts/ci/jestSequencer.js; rewrite with node scripts/ci/jest-durations.js jest.json',
    files: sorted,
}, null, 2) + '\n');
console.log(`${Object.keys(sorted).length} files written to ${output}`);
