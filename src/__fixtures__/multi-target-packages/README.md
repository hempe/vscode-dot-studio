# Multi-target packages

A multi-targeted library (`Lib`, net8.0 and net10.0) that writes some package references per target framework (#116):

- `Newtonsoft.Json` 13.0.1 for both frameworks (no condition)
- `Serilog` 3.1.1 for net8.0 and 4.0.0 for net10.0 (an ItemGroup per framework)
- `Polly` 8.0.0 for net8.0 only

`App` (net10.0) uses Serilog 4.0.0: Consolidate must not count Lib's per-framework versions as a difference.

Used by `src/test/unit/services/nuget/frameworkPackageReferences.test.ts` and `src/test/e2e/check-nuget-per-framework.mjs`
(the packages come from a local feed, see `cpm-lib.mjs`).
