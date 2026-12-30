# dotnet/sdk: a stale package assets cache after a design-time build overlaps a restore

Draft, not posted (nothing upstream before 2.0 ships).

## What happens

`ResolvePackageAssets` writes `obj/<config>/<tfm>/<project>.assets.cache` and reuses it while the cache is newer than
`project.assets.json` and the task's settings hash matches. A build that reads the assets file, and writes its cache only after a
restore has written a new assets file, leaves a cache built from the old assets but newer than the new ones. Every later build takes
it: the new package's assemblies are missing (CS0246).

In VS Code this is the C# language server's design-time build (it reloads the project when the project file changes) running beside
a `dotnet restore` started from a terminal right after the edit.

## Repro (SDK 11.0.101, Linux)

```bash
dotnet new classlib -n Lib -o Lib && cd Lib && dotnet build
sed -i 's#</Project>#<ItemGroup><PackageReference Include="Newtonsoft.Json" Version="13.0.3" /></ItemGroup></Project>#' Lib.csproj
printf 'using Newtonsoft.Json;\nnamespace Lib; public class C { public JsonSerializer? S; }\n' > Conv.cs
dotnet msbuild -t:ResolvePackageAssets          # the design-time build: old assets, new project
cp obj/Debug/net11.0/Lib.assets.cache /tmp/cache
dotnet restore                                  # the new assets
cp /tmp/cache obj/Debug/net11.0/Lib.assets.cache   # the design-time build's write, after the restore
dotnet build                                    # CS0246: 'Newtonsoft' could not be found
```

`dotnet build --no-incremental` and `dotnet restore --force` fail the same way; `touch obj/project.assets.json` or deleting the cache
fixes it.

## A fix

Validate the cache against the assets file's content, not only its time: store the assets file's length and write time (or a hash)
in the cache header and regenerate when they differ.
