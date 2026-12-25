import { confirmTestProject, isTestProjectCandidate } from './testProjects';
import type { TreeNodeContributor } from '../solution/treeNodeContributors';

/**
 * Test projects in the tree (the test icon, Run Tests) and out of the startup choices: from the test packages of the project file or of
 * the Directory.Build.props above it. Packages from a props file may be under a condition: then MSBuild's answer replaces the mark.
 */
export const testProjectContributor: TreeNodeContributor = {
    marks: ({ projectPath, projectXml, withBuildProps }) => {
        const isTestProject = isTestProjectCandidate(withBuildProps);
        return isTestProject && !isTestProjectCandidate(projectXml)
            ? { marks: { isTestProject }, confirmed: confirmTestProject(projectPath).then(confirmed => ({ isTestProject: confirmed })) }
            : { marks: { isTestProject } };
    },
};
