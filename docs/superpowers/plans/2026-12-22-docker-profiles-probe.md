# Docker launch profiles: probe (2026-12-21)

Roadmap 1.7 item 4. What was tried by hand on Linux (Docker 29.9.3, legacy builder, no compose plugin, no Podman), with a
`dotnet new web` (net8.0) project and the Dockerfile Visual Studio generates (`base` / `build` / `publish` / `final`).

## Visual Studio's fast mode (what we copy)

From the Container Tools docs (container-build, container-launch-settings) and VS's own output:

- `docker build -f <Dockerfile> --target base -t <project>:dev <context>`: only the first stage (`base`, or `ContainerFastModeStage`
  / `DockerfileFastModeStage`), the app is not built in the image. Context: `DockerfileContext`, by default the solution folder (the
  generated Dockerfile copies `Project/Project.csproj`).
- The project is built on the host (our StartupPreBuild task), its folder mounted at `/app` and the solution folder at `/src/`.
- `docker run -dt ... -P --name <project> --entrypoint tail <project>:dev -f /dev/null`: the container idles; the debugger starts the
  app in it (`dotnet /app/bin/Debug/net8.0/App.dll`, cwd `/app`).
- Ports: `publishAllPorts` → `-P` (the Dockerfile's EXPOSE to random host ports); `httpPort` / `sslPort` → `-p host:container`
  with the container's HTTP / HTTPS port (`ASPNETCORE_HTTP_PORTS` / `ASPNETCORE_HTTPS_PORTS` of the profile, else EXPOSE, else 80/443).
  `useSSL` defaults to `sslPort > 0`. `launchUrl` tokens `{Scheme}`, `{ServiceHost}` (localhost), `{ServicePort}`.

## Debugger in the container

- **vsdbg** (what VS and the Docker extension use) is Microsoft-licensed and answers only a client that passes its handshake (the
  Microsoft C# extension). Not usable from our own adapter, nor with the Open VSX extension.
- **The Open VSX C# extension's `pipeTransport`** runs `debuggerPath` on the host with the pipe program as the debuggee
  (`netcoredbg --interpreter=vscode -- docker exec ...`): not a remote debugger. Microsoft's `pipeTransport` would work but only with vsdbg.
- **netcoredbg (MIT) in the container, spoken to directly**: our own debug type whose adapter is
  `docker exec -i <container> /remote_debugger/netcoredbg --interpreter=vscode`. Works independently of which C# extension is
  installed. Probed: initialize, launch, setBreakpoints by the **host path** of `Program.cs`, the breakpoint hit (`reason: breakpoint`,
  stack frame with the host path), disconnect ends the app. The pdb holds host paths because the host built it, so no `sourceFileMap`.
- netcoredbg 3.2.0-1092 (latest) needs glibc 2.38: fails in `aspnet:8.0` (Debian 12, glibc 2.36). **3.1.2-1054** needs 2.34:
  runs on Debian 12 and Ubuntu 24.04 images. Pinned to that, downloaded once from its GitHub release (linux-amd64 / linux-arm64 by
  the engine's architecture) into the extension's global storage, mounted read-only at `/remote_debugger`. No musl build: Alpine
  images can't be debugged (run works).
- netcoredbg's `program` must be the dll (it runs `dotnet <program>` itself); `program: "dotnet"` with the dll as an argument fails.
  `--additionalProbingPath` is not needed: an app's build output already has its package assemblies.
- The base image's `USER $APP_UID` (uid 1654) reads the mounted project as long as the files are world-readable (the default).

## Engine

- `docker`, then `podman`: the first whose `info` answers; `shinobi.containers.engine` forces one. Podman takes the same
  build/run/exec/port arguments. Podman not installed here: unverified (and SELinux hosts would need `:z` on the mounts).

## docker compose (.dcproj)

No compose here (no `docker compose` plugin, no `docker-compose`, no `podman-compose`): nothing could be run. VS writes
`docker-compose.override.yml`-like files (`docker-compose.vs.debug.g.yml`) with the same mounts and `tail -f /dev/null`
entrypoints per service and attaches to each service marked in `launchSettings.json` (`serviceActions`). Feasible with the same
adapter per service, but left for later: it can't be checked on this machine.

## Not like VS

- HTTPS: the host's development certificate is exported (`dotnet dev-certs https -ep`, a random password) into global storage and
  given to Kestrel through `ASPNETCORE_Kestrel__Certificates__Default__Path/Password` (VS mounts `ASP.NET/Https` and puts the
  password into user secrets).
- Only fast mode; VS's regular mode (Release: the whole Dockerfile) is not done.
- Hot Reload in the container: no.
