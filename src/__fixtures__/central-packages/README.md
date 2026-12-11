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

Nothing here is restored or built: the tests only evaluate the projects with MSBuild (no network).
