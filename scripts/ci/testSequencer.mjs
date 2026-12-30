// Vitest's sequencer (vitest.config.mts): `--shard=i/n` splits by the files' running times (scripts/ci/testShards.js) instead
// of by count, and in CI the known slow files start first, so that no shard ends with one
import { BaseSequencer } from 'vitest/node';
import shards from './testShards.js';

const fileOf = spec => spec.moduleId;

export default class BalancedSequencer extends BaseSequencer {
    async shard(files) {
        const { root, shard } = this.ctx.config;
        return shards.shard(files, shard.index, shard.count, root, fileOf);
    }

    async sort(files) {
        if (!process.env.CI) {
            return super.sort(files);
        }
        return shards.slowestFirst(files, this.ctx.config.root, fileOf);
    }
}
