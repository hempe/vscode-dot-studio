/**
 * CI runs the jest files in parallel shards (`jest --shard=i/n`, .github/workflows/ci.yml); scripts/ci/jestSequencer.js splits
 * them by their running times (issue #74). Each shard computes the split on its own, so the split has to give every file to
 * exactly one shard, whatever order Jest lists the files in.
 */
import { describe, expect, it } from "vitest";

import * as path from 'path';

const sequencer = require('../../../../scripts/ci/jestSequencer');
const durations: { files: Record<string, number> } = require('../../../../scripts/ci/jest-durations.json');

const rootDir = path.resolve(__dirname, '..', '..', '..', '..');
const test = (file: string) => ({ path: path.join(rootDir, ...file.split('/')), context: { config: { rootDir } } });

const known = Object.keys(durations.files);
const small = Array.from({ length: 200 }, (_, i) => `src/test/unit/small/file${i}.test.ts`);
const all = [...known, ...small].map(test);

const files = (shard: { tests: { path: string }[] }) => shard.tests.map(t => t.path);
const time = (shard: { tests: { path: string }[] }) => shard.tests
    .map(t => durations.files[path.relative(rootDir, t.path).split(path.sep).join('/')] ?? sequencer.SMALL_FILE)
    .reduce((a: number, b: number) => a + b, 0);

describe('balanced jest shards (scripts/ci/jestSequencer.js)', () => {
    it.each([2, 3, 4])('%i shards together have every file once', count => {
        const shards = sequencer.split(all, count);
        const union = shards.flatMap(files);
        expect(union).toHaveLength(all.length);
        expect(new Set(union)).toEqual(new Set(all.map(t => t.path)));
    });

    it('splits the same way whatever order the files come in', () => {
        const reversed = [...all].reverse();
        const shuffled = [...all].sort((a, b) => (a.path.length % 7) - (b.path.length % 7));
        for (const count of [2, 3]) {
            const expected = sequencer.split(all, count).map(files);
            expect(sequencer.split(reversed, count).map(files)).toEqual(expected);
            expect(sequencer.split(shuffled, count).map(files)).toEqual(expected);
        }
    });

    it('gives the shards about the same time', () => {
        const times = sequencer.split(all, 3).map(time);
        const slowestFile = Math.max(...Object.values(durations.files));
        expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(slowestFile);
    });

    it('shard() picks the i-th of n (1-based, as in --shard=i/n)', () => {
        const instance = new sequencer();
        const shards = sequencer.split(all, 3).map(files);
        expect(instance.shard(all, { shardIndex: 1, shardCount: 3 }).map((t: { path: string }) => t.path)).toEqual(shards[0]);
        expect(instance.shard(all, { shardIndex: 3, shardCount: 3 }).map((t: { path: string }) => t.path)).toEqual(shards[2]);
    });

    it('jest-durations.json keeps paths relative to the repository, with forward slashes', () => {
        for (const file of known) {
            expect(file).toMatch(/^src\/[^\\]+\.(test|spec)\.tsx?$/);
        }
    });
});
