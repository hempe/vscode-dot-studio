# Roslyn language server: new C# files don't join their project on Windows

Seen with ms-dotnettools.csharp 11.10.7 (Roslyn 5.14.0-1.26561.8) on GitHub's Windows runner, 2026-12-25. Not posted (until 2.0 ships).

## What happens

A `.cs` file created on disk after its project loaded stays out of the project. It lands in the server's miscellaneous files (a file-based program): no project references, and handlers that look up documents per project don't find it. On Linux the same file joins the project.

## Repro

1. Open a folder with a solution on Windows; wait until the server has loaded the projects.
2. Write `Pricing/Shape.cs` into a project's folder from outside the editor.
3. Open it: the C# log shows `[FileBasedProgramsProjectSystem] Successfully completed load of c:\...\Shape.cs`; the project is not loaded again.

## Cause

- `LanguageServerProjectSystem.OpenSolutionAsync` / `OpenProjectsAsync` upper-case the drive letter (`NormalizeDriveLetter`): the project folder is `C:\...`.
- `ParsedUri.FsPath` lower-cases it: the file event from the client says `c:\...`.
- `LoadedProject.SourceFileCreatedOrDeletedChangeContext_FileChanged` asks `Matcher.Match(projectDirectory, filePath)`. FileSystemGlobbing's `InMemoryDirectoryInfo.IsRootDirectory` compares the two with `StringComparison.Ordinal`, so no glob matches and the project is not reloaded.

## Fix to propose

Compare paths without case on Windows: either normalize the drive letter of the event's path the same way before the glob match, or make `InMemoryDirectoryInfo` honour the matcher's comparison (dotnet/runtime).

## Our workaround

`src/services/shared/languageServerNewFiles.ts`: on Windows, a C# or Razor file created or deleted in a project folder (not bin/obj) sends `workspace/didChangeWatchedFiles` for the project file. The server's project-file watch compares without case, so it reloads the project, with the new file.
