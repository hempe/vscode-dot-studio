import { beforeEach, describe, expect, test, vi } from "vitest";
import * as path from 'path';

vi.mock('vscode', () => ({ window: { createOutputChannel: () => ({ appendLine: () => { } }) } }), { virtual: true });

const projects = new Map<string, unknown>();
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => ({ projects }) },
}));

import { projectForPath } from '../../../../services/templates/templateService';

const root = path.resolve('/repo');
const at = (...parts: string[]) => path.join(root, ...parts);

describe('projectForPath', () => {
    beforeEach(() => projects.clear());

    test('picks the project with the deepest folder, not the longest project file path', () => {
        projects.set(at('Web', 'AVeryLongProjectFileNameForTheWebProject.csproj'), {});
        projects.set(at('Web', 'Tools', 'T.csproj'), {});
        expect(projectForPath(at('Web', 'Tools', 'Helper.cs'))).toBe(at('Web', 'Tools', 'T.csproj'));
        expect(projectForPath(at('Web', 'Program.cs'))).toBe(at('Web', 'AVeryLongProjectFileNameForTheWebProject.csproj'));
    });

    test('a folder whose name starts with two dots is inside the project', () => {
        projects.set(at('Web', 'Web.csproj'), {});
        expect(projectForPath(at('Web', '..data', 'x.txt'))).toBe(at('Web', 'Web.csproj'));
        expect(projectForPath(at('Other', 'x.txt'))).toBeUndefined();
    });

    test('.NET only when asked: the .NET features skip other MSBuild projects', () => {
        // Visual Studio's docker-compose.dcproj next to the .sln: a file at the root is not a .NET project's
        projects.set(at('docker-compose.dcproj'), {});
        projects.set(at('Web', 'Web.csproj'), {});
        projects.set(at('Web', 'client', 'client.esproj'), {});
        expect(projectForPath(at('Web', 'client', 'main.js'))).toBe(at('Web', 'client', 'client.esproj'));
        expect(projectForPath(at('Web', 'client', 'main.js'), 'dotnet')).toBe(at('Web', 'Web.csproj'));
        expect(projectForPath(at('README.md'))).toBe(at('docker-compose.dcproj'));
        expect(projectForPath(at('README.md'), 'dotnet')).toBeUndefined();
        expect(projectForPath(at('Web', 'Program.cs'), 'dotnet')).toBe(at('Web', 'Web.csproj'));
    });
});
