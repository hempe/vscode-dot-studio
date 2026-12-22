// Jest's test sequencer with shards of about equal running time (CI runs `jest --shard=i/n` in parallel jobs, issue #74).
// Jest's own shard() cuts the files by a hash of their path into parts of equal count, which here gave one shard 2.5 times the
// time of another: the slow files (real dotnet/MSBuild, the webpack build of the webviews) are few. This one fills the shards
// with the slowest files first, each into the shard with the least time so far, by the times in jest-durations.json (seconds
// per file, only files of a second or more; `node scripts/ci/jest-durations.js jest.json` rewrites it from a run's
// `--json` result). Files not in it count as SMALL_FILE. Every shard computes the same split from the same list of files, so
// together they run every file once; a stale durations file only makes the shards less even.
const path = require('path');
const Sequencer = require('@jest/test-sequencer').default;
const durations = require('./jest-durations.json');

/** Seconds counted for a test file not in jest-durations.json (most files take well under a second) */
const SMALL_FILE = 0.4;

/** The test file's path relative to the repository, with forward slashes (the key in jest-durations.json) */
function key(test) {
    return path.relative(test.context.config.rootDir, test.path).split(path.sep).join('/');
}

function weight(test) {
    return durations.files[key(test)] ?? SMALL_FILE;
}

/** The tests split into `count` lists of about equal time: slowest first, each into the least filled list (ties: the first) */
function split(tests, count) {
    const ordered = [...tests]
        .map(test => ({ test, key: key(test), weight: weight(test) }))
        .sort((a, b) => b.weight - a.weight || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const shards = Array.from({ length: count }, () => ({ time: 0, tests: [] }));
    for (const item of ordered) {
        const target = shards.reduce((least, shard) => shard.time < least.time ? shard : least);
        target.time += item.weight;
        target.tests.push(item.test);
    }
    return shards;
}

class BalancedSequencer extends Sequencer {
    shard(tests, { shardIndex, shardCount }) {
        return split(tests, shardCount)[shardIndex - 1].tests;
    }

    // In CI no cache tells Jest which files were slow last time: start the known slow ones first, so that no shard ends with one
    sort(tests) {
        if (!process.env.CI) {
            return super.sort(tests);
        }
        return [...tests].sort((a, b) => weight(b) - weight(a) || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
    }
}

module.exports = BalancedSequencer;
module.exports.split = split;
module.exports.SMALL_FILE = SMALL_FILE;
