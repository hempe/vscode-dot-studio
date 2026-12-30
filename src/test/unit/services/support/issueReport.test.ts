import { buildReport, homeFolderVariants, replaceHomeFolder, redactSecrets, issueUrl, MAX_ISSUE_URL, ReportInfo } from '../../../../services/support/issueReport';
import { RecentLog } from '../../../../core/recentLog';

const info: ReportInfo = {
    editor: { name: 'Visual Studio Code', version: '1.107.0', host: 'desktop', language: 'zh-cn' },
    extension: { id: 'shinobi.dotnet-studio', version: '1.9.0' },
    csharp: [{ id: 'ms-dotnettools.csharp', version: '2.100.11', active: true }],
    devKit: undefined,
    sdks: '10.0.100 [/home/alice/.dotnet/sdk]\n8.0.400 [/usr/share/dotnet/sdk]',
    workspaceSdk: '10.0.100',
    os: 'Linux 6.12.1 x64',
    solution: { format: '.slnx', projects: 4 },
    log: ['10:00:00.000 [info] [Solution] Loaded /home/alice/src/Shop/Shop.slnx'],
};

describe('buildReport', () => {
    it('fills the bug template: description, steps, setup and the log', () => {
        const text = buildReport(info);
        expect(text).toContain('**What happened, and what you expected**');
        expect(text).toContain('**Steps**');
        expect(text).toContain('- Editor: Visual Studio Code 1.107.0 (desktop, language zh-cn)');
        expect(text).toContain('- Shinobi .NET Studio: 1.9.0');
        expect(text).toContain('- C# extension: ms-dotnettools.csharp 2.100.11 (active)');
        expect(text).toContain('- C# Dev Kit: not installed');
        expect(text).toContain('10.0.100 [/home/alice/.dotnet/sdk]');
        expect(text).toContain('- .NET SDK this workspace uses (`dotnet --version`): 10.0.100');
        expect(text).toContain('- OS: Linux 6.12.1 x64');
        expect(text).toContain('- Solution: .slnx, 4 projects');
        expect(text).toContain('[Solution] Loaded /home/alice/src/Shop/Shop.slnx');
    });

    it('puts a given description in place and says when no C# extension or solution is there', () => {
        const text = buildReport({ ...info, description: 'The refactorings do not load', csharp: [], solution: undefined, log: [] });
        expect(text).toMatch(/\*\*What happened, and what you expected\*\*\n\nThe refactorings do not load\n/);
        expect(text).toContain('- C# extension: none installed or turned on');
        expect(text).toContain('- Solution: none open');
        expect(text).toContain('(no log lines yet)');
    });

    it('names both C# extensions when both are installed, and a single project in the singular', () => {
        const text = buildReport({ ...info, csharp: [info.csharp[0], { id: 'muhammad-sammy.csharp', version: '2.90.0', active: false }], solution: { format: '.sln', projects: 1 } });
        expect(text).toContain('- C# extension: ms-dotnettools.csharp 2.100.11 (active), muhammad-sammy.csharp 2.90.0 (not active)');
        expect(text).toContain('- Solution: .sln, 1 project');
    });

    it('names the C# Dev Kit when it is installed', () => {
        expect(buildReport({ ...info, devKit: '1.30.0' })).toContain('- C# Dev Kit: 1.30.0');
    });

    it('carries no environment variables', () => {
        process.env.SHINOBI_TEST_SECRET = 'do-not-send';
        expect(buildReport(info)).not.toContain('do-not-send');
        delete process.env.SHINOBI_TEST_SECRET;
    });
});

describe('replaceHomeFolder', () => {
    it('replaces the home folder with ~ and counts the places', () => {
        const { text, count } = replaceHomeFolder('a /home/alice/x and /home/alice and /home/alicex', homeFolderVariants('/home/alice', 'linux'));
        expect(text).toBe('a ~/x and ~ and /home/alicex');
        expect(count).toBe(2);
    });

    it('on Windows also finds the folder with forward slashes, in another case and in a file URI', () => {
        const variants = homeFolderVariants('C:\\Users\\Alice', 'win32');
        const { text, count } = replaceHomeFolder('C:\\Users\\Alice\\src c:/users/alice/src file:///c%3A/Users/Alice/src', variants);
        expect(text).toBe('~\\src ~/src file:///~/src');
        expect(count).toBe(3);
    });

    it('leaves the text alone without a home folder', () => {
        expect(replaceHomeFolder('/home/alice', homeFolderVariants('', 'linux'))).toEqual({ text: '/home/alice', count: 0 });
        expect(replaceHomeFolder('/home/alice', homeFolderVariants('/', 'linux'))).toEqual({ text: '/home/alice', count: 0 });
    });
});

describe('redactSecrets', () => {
    it('hides passwords, tokens, keys and the credentials in URLs', () => {
        const text = redactSecrets([
            'ClearTextPassword="hunter2"',
            'password: hunter2',
            'Authorization: Bearer abc.def',
            'api_key=k123 apikey=k456',
            'https://bob:s3cret@pkgs.dev.azure.com/feed/index.json',
            'token=ghp_abcdefghijklmnopqrstuvwxyz0123456789',
            'a plain line stays',
        ].join('\n'));
        expect(text).not.toMatch(/hunter2|abc\.def|k123|k456|s3cret|ghp_abc/);
        expect(text).toContain('https://***@pkgs.dev.azure.com/feed/index.json');
        expect(text).toContain('a plain line stays');
    });

    it('hides Azure storage and Service Bus keys and SAS signatures', () => {
        const text = redactSecrets([
            'DefaultEndpointsProtocol=https;AccountName=shop;AccountKey=Abc+/def123==;EndpointSuffix=core.windows.net',
            'Endpoint=sb://x.servicebus.windows.net/;SharedAccessKeyName=Root;SharedAccessKey=K3yValue=',
            'BlobEndpoint=https://a.blob.core.windows.net;SharedAccessSignature=sv=2022-11-02&ss=b&sig=SasSig1%2B%3D',
            'GET https://a.blob.core.windows.net/c/f.txt?sv=2022-11-02&se=2026-12-31&sig=UrlSig2%2Bx%3D&sp=r failed',
        ].join('\n'));
        expect(text).not.toMatch(/Abc\+\/def123|K3yValue|SasSig1|UrlSig2/);
        expect(text).toContain('AccountName=shop;AccountKey=***;EndpointSuffix=core.windows.net');
        expect(text).toContain('SharedAccessKeyName=Root;');
        expect(text).toContain('&sp=r failed');
    });

    it('hides bearer tokens without an Authorization: prefix, and JWTs', () => {
        const text = redactSecrets([
            'sending request with Bearer abc123.Tok-en_ to the feed',
            'id_token eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
        ].join('\n'));
        expect(text).not.toMatch(/abc123|eyJhbGci|SflKxw/);
        expect(text).toContain('to the feed');
    });

    it('hides Azure DevOps personal access tokens after a key and in NuGet.Config values', () => {
        const pat = 'abcdefghijklmnopqrstuvwxyz234567abcdefghijklmnopqrst';
        expect(pat).toHaveLength(52);
        const text = redactSecrets([
            `pat=${pat}`,
            `PersonalAccessToken: "${pat}"`,
            `VSS_NUGET_ACCESSTOKEN=${pat}`,
            `<add key="Username" value="me" /><add key="Token" value="${pat}" />`,
            `<add key="feed" value="${pat}" />`,
        ].join('\n'));
        expect(text).not.toContain(pat);
        expect(text).toContain('<add key="Username" value="me" />');
    });

    it('hides NuGet.Config passwords (key="ClearTextPassword" value="...") in any case, and connection string passwords with spaces', () => {
        const text = redactSecrets([
            '<add key="ClearTextPassword" value="hunter2 with spaces" />',
            "<add key='Password' value='AQAAANCMnd8BFdERjHoAwE' />",
            '<add key="password"  value="lower1" />',
            'Server=.;Database=Shop;User ID=sa;Password = my secret pw;TrustServerCertificate=True',
            'Host=db;Username=app;Pwd=p@ss word',
        ].join('\n'));
        expect(text).not.toMatch(/hunter2|AQAAANCMnd8B|lower1|my secret|p@ss|ss word/);
        expect(text).toContain('User ID=sa;');
        expect(text).toContain(';TrustServerCertificate=True');
    });

    it('keeps paths, GUIDs, assembly hashes and public key tokens', () => {
        const lines = [
            '/home/user/src/Shop/Shop.Web/Shop.Web.csproj',
            'C:\\Users\\me\\source\\repos\\Shop\\Shop.sln',
            'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Shop", "Shop.csproj", "{3F2504E0-4F89-11D3-9A0C-0305E82C3301}"',
            '"sha512": "nW9U8l2nKUxJ7Ek8PDlnQ0ZsmVWjbGxbWQkOsW1TS2bK0ArG8CzqYjbjuSA8PpeGwZqGbqNkn2+3mL5S4sbILA=="',
            'System.Runtime, Version=8.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a',
            'abcdefghijklmnopqrstuvwxyz234567abcdefghijklmnopqrst is only a word here',
            'the token was refused; check the password',
        ];
        expect(redactSecrets(lines.join('\n'))).toBe(lines.join('\n'));
    });
});

describe('issueUrl', () => {
    const base = 'https://github.com/hempe/vscode-dot-studio/issues';

    it('opens a new issue with the title, the body and the bug label', () => {
        const { url, inClipboard } = issueUrl(base, 'Tree empty', 'body & more #1');
        expect(inClipboard).toBe(false);
        const parsed = new URL(url);
        expect(parsed.origin + parsed.pathname).toBe(`${base}/new`);
        expect(parsed.searchParams.get('title')).toBe('Tree empty');
        expect(parsed.searchParams.get('body')).toBe('body & more #1');
        expect(parsed.searchParams.get('labels')).toBe('bug');
    });

    it('leaves a too long body to the clipboard and says so in the issue', () => {
        const body = 'x'.repeat(MAX_ISSUE_URL);
        const { url, inClipboard } = issueUrl(base, '', body);
        expect(inClipboard).toBe(true);
        expect(url.length).toBeLessThan(MAX_ISSUE_URL);
        expect(new URL(url).searchParams.get('body')).toMatch(/clipboard/);
        expect(new URL(url).searchParams.has('title')).toBe(false);
    });
});

describe('RecentLog', () => {
    it('keeps the newest lines up to its size, with time and level', () => {
        const recent = new RecentLog(3, () => new Date(2026, 11, 24, 9, 5, 7, 42));
        for (const n of [1, 2, 3, 4]) recent.add('info', `line ${n}`);
        expect(recent.lines()).toEqual(['09:05:07.042 [info] line 2', '09:05:07.042 [info] line 3', '09:05:07.042 [info] line 4']);
        expect(recent.lines(1)).toEqual(['09:05:07.042 [info] line 4']);
    });
});
