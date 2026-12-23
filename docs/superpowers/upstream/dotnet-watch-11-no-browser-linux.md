# Draft: dotnet watch (SDK 11.0.101) does not open the browser on Linux

Not posted (rule until 2.0 ships: local list only). Found 2026-12-23 by the .NET 11 measurement (branch `test/2.0-dotnet11`).

## Repro

Microsoft's SDK 11.0.101 (linux-x64 tarball), no other SDK in PATH:

```
dotnet new web -n W -o w && cd w            # Properties/launchSettings.json: "http" profile, launchBrowser: true
mkdir ../bin && printf '#!/bin/sh\necho "$@" >> ../opened.txt\n' > ../bin/xdg-open && chmod +x ../bin/xdg-open
PATH=$PWD/../bin:$PATH DISPLAY=:93 dotnet watch --verbose run --launch-profile http
```

Expected: once the app logs "Now listening on: http://localhost:5121", dotnet watch opens that URL (xdg-open is called;
`../opened.txt` has the URL), as SDK 10's dotnet watch does.

Seen: the app starts ("Using browser-refresh middleware", "Now listening on ..."), no browser launch is logged and `xdg-open`
is never called. Same with the app retargeted to `net10.0`, with and without `--non-interactive`, with `DOTNET_WATCH_BROWSER_PATH`
pointing at the stand-in, and with Arch's source-built SDK 11.0.101.

## Still to do before posting

- The same machine with SDK 10's dotnet watch (Arch's SDK 10.0.116 failed to build the app there with NETSDK1226, so it is
  not yet shown that SDK 10 opens the browser in this exact setup)
- Search dotnet/sdk for an open issue (browser launch, `launchBrowser`, Linux, 11.0)

## Our side

`check-dotnet-watch.mjs` ("the browser was opened on ... (launchBrowser of the profile)") fails on Linux with this SDK, for the
sample on net10.0 and on net11.0. The extension starts `dotnet watch run --launch-profile <profile>` and leaves the browser to it;
a workaround would be opening the profile's URL ourselves once the app listens (Visual Studio opens the browser itself).
