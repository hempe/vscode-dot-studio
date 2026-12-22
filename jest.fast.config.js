// `npm run test:fast`: the Jest tests without the ones that run the real dotnet CLI or MSBuild (see
// src/test/unit/testSupport/dotnet.ts). `npm test` and CI run all of them.
const base = require('./jest.config');

// Jest's workers inherit the environment of this process: `withDotnet` tests skip themselves
process.env.SHINOBI_TEST_FAST = '1';

module.exports = {
    ...base,
    testPathIgnorePatterns: [...base.testPathIgnorePatterns, '\\.(msbuild|dotnet)\\.test\\.tsx?$'],
};
