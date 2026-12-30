// Shards of about equal running time (CI runs `vitest --shard=i/n` in parallel jobs, issue #74), used by the sequencer of
// vitest.config.mts (scripts/ci/testSequencer.mjs). A split by count (Vitest's own shard() cuts the files by a hash of their path
// into parts of equal count) gave one shard 2.5 times the time of another: the slow files (real dotnet/MSBuild, the webpack build
// of the webviews) are few. This one fills the shards with the slowest files first, each into the shard with the least time so
// far, by the times in test-durations.json (seconds per file, only files of a second or more; `node scripts/ci/test-durations.js
// vitest.json` rewrites it from a run's `--reporter=json` result). Files not in it count as SMALL_FILE. Every shard computes the
// same split from the same list of files, so together they run every file once; a stale durations file only makes the shards
// less even.
const path = require('path');
const durations = require('./test-durations.json');

/** Seconds counted for a test file not in test-durations.json (most files take well under a second) */
const SMALL_FILE = 0.4;

/** The test file's path relative to the repository root, with forward slashes (the key in test-durations.json) */
function key(root, file) {
    return path.relative(root, file).split(path.sep).join('/');
}

function weight(root, file) {
    return durations.files[key(root, file)] ?? SMALL_FILE;
}

/**
 * The files split into `count` lists of about equal time: slowest first, each into the least filled list (ties: the first)
 * @template T
 * @param {T[]} items
 * @param {number} count
 * @param {string} root the repository root
 * @param {(item: T) => string} fileOf the absolute path of an item's test file
 * @returns {{ time: number, tests: T[] }[]}
 */
function split(items, count, root, fileOf) {
    const ordered = [...items]
        .map(item => ({ item, key: key(root, fileOf(item)), weight: weight(root, fileOf(item)) }))
        .sort((a, b) => b.weight - a.weight || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const shards = Array.from({ length: count }, () => ({ time: 0, tests: [] }));
    for (const entry of ordered) {
        const target = shards.reduce((least, shard) => shard.time < least.time ? shard : least);
        target.time += entry.weight;
        target.tests.push(entry.item);
    }
    return shards;
}

/** The items of shard `index` of `count` (1-based, as in --shard=i/n) */
function shard(items, index, count, root, fileOf) {
    return split(items, count, root, fileOf)[index - 1].tests;
}

/** The items with the known slow files first (in CI no cache tells Vitest which files were slow last time) */
function slowestFirst(items, root, fileOf) {
    return [...items].sort((a, b) => weight(root, fileOf(b)) - weight(root, fileOf(a))
        || (key(root, fileOf(a)) < key(root, fileOf(b)) ? -1 : key(root, fileOf(a)) > key(root, fileOf(b)) ? 1 : 0));
}

module.exports = { split, shard, slowestFirst, SMALL_FILE };
