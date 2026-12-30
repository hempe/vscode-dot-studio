# Central Package Management fixtures

- `cpm/`: `Directory.Packages.props` turns CPM on, has `PackageVersion`s for Newtonsoft.Json and Serilog, imports
  `Packages.Extra.props` (Polly) and adds the global reference Microsoft.SourceLink.GitHub.
  - `App`: Newtonsoft.Json, Serilog, Polly from the central versions (and the global one)
  - `Override`: Newtonsoft.Json with `VersionOverride="13.0.2"`
  - `GlobalOnly`: no references of its own, only the global one
  - `OptOut`: Serilog, and `<GlobalPackageReference Remove=...>`: no global package
  - `Legacy`: `ManagePackageVersionsCentrally` false, its own `Version` (a mixed solution)
- `plain/`: no CPM at all
- `convert/`: no CPM yet, for Convert to Central Package Management (`Convert.slnx`)
  - `App`: Newtonsoft.Json 13.0.3, Serilog 3.1.1 with `PrivateAssets`
  - `Lib`: Newtonsoft.Json 13.0.1 as a `<Version>` element (differs from the others), Serilog 3.1.1
  - `Multi`: `net8.0;net10.0`, Microsoft.Extensions.Logging.Abstractions 8.0.0 / 10.0.0 in conditional ItemGroups
  - `Floating`: Serilog `3.1.*` (CPM refuses floating versions: the project keeps its versions)
- `shared/`: no CPM, for Move Shared Packages to Directory.Build.props (`Shared.slnx`); a `Directory.Build.props` next to the
  solution sets only `Company`
  - `src/App`, `src/Lib`: Newtonsoft.Json (13.0.3 and 13.0.1 as a `<Version>` element), StyleCop.Analyzers with
    `PrivateAssets` and `IncludeAssets` as child elements (in a different order)
  - `tests/App.Tests`, `tests/Lib.Tests`: coverlet.collector, Microsoft.NET.Test.Sdk (17.14.1 and 17.14.0), xunit (under a
    `Condition` in Lib.Tests, so it is not offered)
  - `tests/Other.Tests`: no packages (it gets the test packages when they move to `tests/Directory.Build.props`)

Nothing here is restored or built: the tests only evaluate the projects with MSBuild (no network).
