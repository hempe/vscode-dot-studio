import * as path from 'path';
import { parseLaunchSettings } from '../../../../parsers/launchSettingsRead';
import { baseProfile, checkApiVersion, logMessage, notificationLine, parseRunSessionRequest, PROTOCOL_VERSIONS, serviceStart, sessionInfo } from './protocol';

const project = path.resolve('/repo/Shop.Api/Shop.Api.csproj');
const SETTINGS = parseLaunchSettings(JSON.stringify({
    profiles: {
        http: { commandName: 'Project', commandLineArgs: '--from-http "a b"', environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development', KEEP: 'profile' } },
        https: { commandName: 'Project', workingDirectory: 'data', environmentVariables: { FROM: 'https' } },
        'IIS Express': { commandName: 'IISExpress' },
    },
}));

describe('sessionInfo', () => {
    it('advertises the three known protocol versions and the project launch configuration', () => {
        expect(sessionInfo()).toEqual({ protocols_supported: ['2024-03-03', '2024-04-23', '2025-10-01'], supported_launch_configurations: ['project'] });
    });
});

describe('checkApiVersion', () => {
    it.each(PROTOCOL_VERSIONS)('accepts %s as it is', version => {
        expect(checkApiVersion(version)).toEqual({ ok: true, value: version });
    });

    it('reads a version between two known ones as given', () => {
        expect(checkApiVersion('2025-01-01')).toEqual({ ok: true, value: '2025-01-01' });
    });

    it('reads a newer version as the newest we know (the spec: try to parse it)', () => {
        expect(checkApiVersion('2027-06-01')).toEqual({ ok: true, value: '2025-10-01' });
    });

    it('reads a request without api-version as the baseline', () => {
        expect(checkApiVersion(null)).toEqual({ ok: true, value: '2024-03-03' });
    });

    it('refuses an older version with 400 and says to update Aspire', () => {
        const result = checkApiVersion('2023-12-01');
        expect(result).toMatchObject({ ok: false, status: 400, error: { code: 'ProtocolVersionNotSupported' } });
        expect(!result.ok && result.error.message).toMatch(/Update the Aspire packages/);
    });

    it('refuses a version that is not a date', () => {
        expect(checkApiVersion('v2')).toMatchObject({ ok: false, status: 400, error: { code: 'InvalidApiVersion' } });
    });
});

describe('parseRunSessionRequest', () => {
    it('reads the project launch configuration, the environment and the arguments', () => {
        const result = parseRunSessionRequest({
            launch_configurations: [{ type: 'project', project_path: project, mode: 'NoDebug', launch_profile: 'http', build_configuration: 'Release', suppress_build: true, extra: 1 }],
            env: [{ name: 'NO_COLOR', value: '1' }, { name: 'EMPTY', value: '' }],
            args: ['-v', '1'],
        });
        expect(result).toEqual({
            ok: true,
            value: {
                launch: { type: 'project', project_path: project, mode: 'NoDebug', launch_profile: 'http', build_configuration: 'Release', suppress_build: true },
                env: [{ name: 'NO_COLOR', value: '1' }, { name: 'EMPTY', value: '' }],
                args: ['-v', '1'],
            },
        });
    });

    it('takes the project one among several launch configurations', () => {
        const result = parseRunSessionRequest({ launch_configurations: [{ type: 'python', program_path: 'a.py' }, { type: 'project', project_path: project }] });
        expect(result.ok && result.value.launch.project_path).toBe(project);
    });

    it('keeps args absent when the request has none or null (the profile\'s then apply)', () => {
        for (const args of [undefined, null]) {
            const result = parseRunSessionRequest({ launch_configurations: [{ type: 'project', project_path: project }], args });
            expect(result.ok && 'args' in result.value).toBe(false);
        }
    });

    it('keeps an empty args list (it replaces the profile\'s)', () => {
        const result = parseRunSessionRequest({ launch_configurations: [{ type: 'project', project_path: project }], args: [] });
        expect(result.ok && result.value.args).toEqual([]);
    });

    it.each([
        ['no launch configurations', {}, 'InvalidRequest'],
        ['only a python configuration', { launch_configurations: [{ type: 'python', program_path: 'a.py' }] }, 'UnsupportedLaunchConfiguration'],
        ['a project without project_path', { launch_configurations: [{ type: 'project' }] }, 'InvalidLaunchConfiguration'],
        ['args that are not texts', { launch_configurations: [{ type: 'project', project_path: project }], args: [1] }, 'InvalidRequest'],
        ['a variable without a name', { launch_configurations: [{ type: 'project', project_path: project }], env: [{ value: 'x' }] }, 'InvalidRequest'],
    ])('refuses %s with 400', (_, body, code) => {
        expect(parseRunSessionRequest(body)).toMatchObject({ ok: false, status: 400, error: { code } });
    });
});

describe('the launch profile rules', () => {
    const request = (launch: object, rest: object = {}) => {
        const parsed = parseRunSessionRequest({ launch_configurations: [{ type: 'project', project_path: project, ...launch }], ...rest });
        if (!parsed.ok) {
            throw new Error(parsed.error.message);
        }
        return parsed.value;
    };

    it('3a: disable_launch_profile means no profile, whatever launch_profile says', () => {
        expect(baseProfile(request({ disable_launch_profile: true, launch_profile: 'http' }).launch, SETTINGS, 'http')).toBeUndefined();
    });

    it('3b: the named profile; none when the project has no such profile', () => {
        expect(baseProfile(request({ launch_profile: 'https' }).launch, SETTINGS, 'http')?.name).toBe('https');
        expect(baseProfile(request({ launch_profile: 'missing' }).launch, SETTINGS, 'http')).toBeUndefined();
    });

    it('3c: without launch_profile, the one named like the AppHost\'s profile; none when there is none', () => {
        expect(baseProfile(request({}).launch, SETTINGS, 'https')?.name).toBe('https');
        expect(baseProfile(request({}).launch, SETTINGS, 'staging')).toBeUndefined();
        expect(baseProfile(request({}).launch, SETTINGS, undefined)).toBeUndefined();
    });

    it('only profiles dotnet run starts (commandName Project)', () => {
        expect(baseProfile(request({ launch_profile: 'IIS Express' }).launch, SETTINGS, undefined)).toBeUndefined();
    });

    it('2a: the request\'s variables go on top of the profile\'s', () => {
        const start = serviceStart(request({ launch_profile: 'http' }, { env: [{ name: 'ASPNETCORE_ENVIRONMENT', value: 'Aspire' }, { name: 'NEW', value: '1' }] }), SETTINGS, undefined);
        expect(start.env).toEqual({ ASPNETCORE_ENVIRONMENT: 'Aspire', KEEP: 'profile', NEW: '1' });
    });

    it('2b: the request\'s arguments replace the profile\'s, an empty list too; absent ones leave the profile\'s command line', () => {
        expect(serviceStart(request({ launch_profile: 'http' }, { args: ['--x'] }), SETTINGS, undefined).args).toEqual(['--x']);
        expect(serviceStart(request({ launch_profile: 'http' }, { args: [] }), SETTINGS, undefined).args).toEqual([]);
        expect(serviceStart(request({ launch_profile: 'http' }), SETTINGS, undefined).args).toBe('--from-http "a b"');
        expect(serviceStart(request({}), SETTINGS, undefined).args).toEqual([]);
    });

    it('the working folder: the profile\'s workingDirectory from the project folder, else the project folder', () => {
        expect(serviceStart(request({ launch_profile: 'https' }), SETTINGS, undefined).cwd).toBe(path.join(path.dirname(project), 'data'));
        expect(serviceStart(request({ launch_profile: 'http' }), SETTINGS, undefined).cwd).toBe(path.dirname(project));
    });

    it('the mode: Debug unless NoDebug (any case); the build configuration: Debug unless given', () => {
        expect(serviceStart(request({}), undefined, undefined)).toMatchObject({ debug: true, buildConfiguration: 'Debug', suppressBuild: false, projectPath: project });
        expect(serviceStart(request({ mode: 'nodebug', build_configuration: 'Release', suppress_build: true }), undefined, undefined))
            .toMatchObject({ debug: false, buildConfiguration: 'Release', suppressBuild: true });
    });
});

describe('notificationLine', () => {
    it('is one JSON object per line', () => {
        expect(notificationLine({ notification_type: 'processRestarted', session_id: 'run-1', pid: 42 }, '2024-04-23'))
            .toBe('{"notification_type":"processRestarted","session_id":"run-1","pid":42}\n');
    });

    it('drops sessionMessage before protocol 2025-10-01, which does not know it', () => {
        const message = { notification_type: 'sessionMessage', session_id: 'run-1', level: 'info', message: 'hi' } as const;
        expect(notificationLine(message, '2024-04-23')).toBeUndefined();
        expect(notificationLine(message, '2025-10-01')).toContain('"sessionMessage"');
    });
});

describe('logMessage', () => {
    it('drops the one trailing line break of an output event', () => {
        expect(logMessage('a\nb\r\n')).toBe('a\nb');
        expect(logMessage('x')).toBe('x');
    });
});
