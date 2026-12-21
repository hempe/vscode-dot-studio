import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readLaunchProfiles } from './launchProfiles';

describe('readLaunchProfiles', () => {
    let dir: string;
    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'launch-profiles-'));
        fs.mkdirSync(path.join(dir, 'Properties'));
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
    const write = (text: string) => fs.writeFileSync(path.join(dir, 'Properties', 'launchSettings.json'), text);

    it('reads Project profiles with comments and trailing commas, and turns numbers and booleans in environment blocks into text', () => {
        write('{ // c\n "profiles": { "web": { "commandName": "Project", "launchBrowser": true, "environmentVariables": { "PORT": 5000, "DEBUG": true, "E": "x", }, }, "iis": { "commandName": "IISExpress" } } }');

        expect(readLaunchProfiles(dir)).toEqual([
            {
                name: 'web',
                commandLineArgs: undefined,
                environmentVariables: { PORT: '5000', DEBUG: 'true', E: 'x' },
                applicationUrl: undefined,
                launchBrowser: true,
                launchUrl: undefined,
            },
        ]);
    });

    it('takes commandName in any case, as the Properties page does ("project" is runnable)', () => {
        write('{ "profiles": { "lower": { "commandName": "project" }, "iis": { "commandName": "iisexpress" } } }');

        expect(readLaunchProfiles(dir).map(profile => profile.name)).toEqual(['lower']);
    });

    it('reads Visual Studio\'s Docker profiles too (they start in a container), marked as such', () => {
        write('{ "profiles": { "http": { "commandName": "Project" }, "Container (Dockerfile)": { "commandName": "Docker", "launchBrowser": true }, "iis": { "commandName": "IISExpress" } } }');

        const profiles = readLaunchProfiles(dir);
        expect(profiles.map(profile => [profile.name, profile.container])).toEqual([['http', undefined], ['Container (Dockerfile)', true]]);
    });

    it('returns no profiles for a malformed file', () => {
        write('{ "profiles": ');

        expect(readLaunchProfiles(dir)).toEqual([]);
    });
});
