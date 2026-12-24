/**
 * CI runs the test files in parallel shards (`vitest run --shard=i/n`, .github/workflows/ci.yml); scripts/ci/testShards.js splits
 * them by their running times (issue #74), for the sequencer of vitest.config.mts (scripts/ci/testSequencer.mjs). Each shard
 * computes the split on its own, so the split has to give every file to exactly one shard, whatever order Vitest lists the files in.
 */
import * as path from 'path';

const shards = require('../../../../scripts/ci/testShards');
const durations: { files: Record<string, number> } = require('../../../../scripts/ci/test-durations.json');

const rootDir = path.resolve(__dirname, '..', '..', '..', '..');
const test = (file: string) => ({ moduleId: path.join(rootDir, ...file.split('/')) });
const fileOf = (spec: { moduleId: string }) => spec.moduleId;
const split = (items: { moduleId: string }[], count: number) => shards.split(items, count, rootDir, fileOf) as { tests: { moduleId: string }[] }[];

const known = Object.keys(durations.files);
const small = Array.from({ length: 200 }, (_, i) => `src/test/unit/small/file${i}.test.ts`);
const all = [...known, ...small].map(test);

const files = (shard: { tests: { moduleId: string }[] }) => shard.tests.map(t => t.moduleId);
const time = (shard: { tests: { moduleId: string }[] }) => shard.tests
    .map(t => durations.files[path.relative(rootDir, t.moduleId).split(path.sep).join('/')] ?? shards.SMALL_FILE)
    .reduce((a: number, b: number) => a + b, 0);

describe('balanced test shards (scripts/ci/testShards.js)', () => {
    it.each([2, 3, 4])('%i shards together have every file once', count => {
        const parts = split(all, count);
        const union = parts.flatMap(files);
        expect(union).toHaveLength(all.length);
        expect(new Set(union)).toEqual(new Set(all.map(t => t.moduleId)));
    });

    it('splits the same way whatever order the files come in', () => {
        const reversed = [...all].reverse();
        const shuffled = [...all].sort((a, b) => (a.moduleId.length % 7) - (b.moduleId.length % 7));
        for (const count of [2, 3]) {
            const expected = split(all, count).map(files);
            expect(split(reversed, count).map(files)).toEqual(expected);
            expect(split(shuffled, count).map(files)).toEqual(expected);
        }
    });

    it('gives the shards about the same time', () => {
        const times = split(all, 3).map(time);
        const slowestFile = Math.max(...Object.values(durations.files));
        expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(slowestFile);
    });

    it('shard() picks the i-th of n (1-based, as in --shard=i/n)', () => {
        const expected = split(all, 3).map(files);
        expect(shards.shard(all, 1, 3, rootDir, fileOf).map(fileOf)).toEqual(expected[0]);
        expect(shards.shard(all, 3, 3, rootDir, fileOf).map(fileOf)).toEqual(expected[2]);
    });

    it('test-durations.json keeps paths relative to the repository, with forward slashes', () => {
        for (const file of known) {
            expect(file).toMatch(/^src\/[^\\]+\.(test|spec)\.tsx?$/);
        }
    });
});
