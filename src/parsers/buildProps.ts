import * as fs from 'fs';
import * as path from 'path';

/**
 * The project file and the Directory.Build.props / Directory.Build.targets files above it, as one text: test packages are often
 * referenced for a whole folder of test projects there (`tests/Directory.Build.props`), and the project file holds only its framework
 */
export function projectTextWithBuildProps(projectPath: string, readFile: (file: string) => string = file => fs.readFileSync(file, 'utf8')): string {
    const texts = [readFile(projectPath)];
    for (let dir = path.dirname(path.resolve(projectPath)); ; dir = path.dirname(dir)) {
        for (const name of ['Directory.Build.props', 'Directory.Build.targets']) {
            try {
                texts.push(readFile(path.join(dir, name)));
            } catch {
                // not there
            }
        }
        if (path.dirname(dir) === dir) {
            break;
        }
    }
    return texts.join('\n');
}
