# dotnet watch of SDK 11 crashes a net10.0 app at start (System.Runtime 11.0.0.0)

For dotnet/sdk. Found 2026-12-30 by our chain on Linux ([#228](https://github.com/hempe/vscode-dot-studio/issues/228)). Not posted (until 2.0 ships).

## What happens

With the .NET 11 SDK (11.0.101) and a project that targets `net10.0`, `dotnet watch` starts the app and the app exits at once:

```
Unhandled exception. System.IO.FileNotFoundException: Could not load file or assembly 'System.Runtime, Version=11.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a'. The system cannot find the file specified.
   at System.Reflection.RuntimeAssembly.GetTypeCore(...)
   at System.StartupHookProvider.CallStartupHook(StartupHookNameOrPath startupHook)
   at System.StartupHookProvider.ProcessStartupHooks(String diagnosticStartupHooks)
dotnet watch ❌ [W (net10.0)] Exited with error code 134
```

`dotnet run` of the same project works.

## Repro

Installed: SDK 8.0.134, 10.0.116, 11.0.101; runtimes Microsoft.AspNetCore.App 10.0.16 and 11.0.1 (Linux x64).

```
dotnet new webapp -n W -f net10.0 -o W
cd W
dotnet watch run --non-interactive
```

## What we found

- `dotnet watch --verbose` shows the hooks it sets:
  `DOTNET_STARTUP_HOOKS=.../dotnet-watch/11.0.101/tools/net11.0/any/hotreload/net6.0/Microsoft.AspNetCore.Watch.BrowserRefresh.dll:.../hotreload/net10.0/Microsoft.Extensions.DotNetDeltaApplier.dll`
- Both files carry the target framework attribute of their folder (`.NETCoreApp,Version=v6.0`, `v10.0`), so the right folders are picked.
- Yet loading a hook asks for System.Runtime 11.0.0.0: one of the two (or an assembly it loads) references the 11.0 reference assemblies.

## Fix to propose

Build the hot reload agents of the `net6.0` and `net10.0` folders against their own reference assemblies (a test that starts a net10.0 app under `dotnet watch` of the newest SDK would catch it).

## Workaround

Not verified yet: a `global.json` pinning a 10.0 SDK, so that SDK 10's `dotnet watch` runs.
