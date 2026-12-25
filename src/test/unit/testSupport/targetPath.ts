import type * as TargetFramework from '../../../services/debug/launch/targetFramework';

/**
 * Launch entries without an MSBuild evaluation. `resolveTargetPath` runs `dotnet msbuild -getProperty:TargetPath` for every
 * entry it writes, about a second each: a test file of launch.json tests spent most of its 20 s there (issue #74). With
 *
 * ```ts
 * vi.mock('<path>/services/debug/launch/targetFramework', async () =>
 *     (await import('<path>/testSupport/targetPath')).withoutMsbuild(await vi.importActual<typeof import('<path>/services/debug/launch/targetFramework')>('<path>/services/debug/launch/targetFramework')));
 * ```
 *
 * it returns the default `bin/<configuration>/<framework>/<project>.dll` at once; a test that checks MSBuild's answer (the
 * artifacts layout, a renamed assembly) sets `targetPathFromMsbuild.enabled = true` and is a `withDotnet` test.
 */
export const targetPathFromMsbuild = { enabled: false };

export function withoutMsbuild(actual: typeof TargetFramework): typeof TargetFramework {
    return {
        ...actual,
        resolveTargetPath: (projectPath, configuration, framework, platform) => targetPathFromMsbuild.enabled
            ? actual.resolveTargetPath(projectPath, configuration, framework, platform)
            : Promise.resolve(actual.defaultTargetPath(projectPath, configuration, framework)),
    };
}
