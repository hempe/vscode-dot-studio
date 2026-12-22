import { addRequest, hostAddressOf, hostVariableName, requestText } from './generateRequest';

describe('generateRequest (Endpoints Explorer > Generate Request)', () => {
    it('the host variable is named after the project as the web templates name it (dots kept, other characters _)', () => {
        expect(hostVariableName('TodoApi')).toBe('TodoApi_HostAddress');
        // dotnet new webapi -n My.Api writes @My.Api_HostAddress into My.Api.http; -n "my-api 2" writes @my_api_2_HostAddress
        expect(hostVariableName('My.Api')).toBe('My.Api_HostAddress');
        expect(hostVariableName('my-api 2')).toBe('my_api_2_HostAddress');
    });

    it('a GET: the route after the host variable, Accept: application/json, ###', () => {
        expect(requestText({ method: 'GET', route: '/weatherforecast' }, 'App_HostAddress')).toBe([
            'GET {{App_HostAddress}}/weatherforecast',
            'Accept: application/json',
            '',
            '###',
            '',
        ].join('\n'));
    });

    it('route parameters become variables with a placeholder value', () => {
        expect(requestText({ method: 'DELETE', route: '/todos/{id:int}/{slug?}/{*rest}' }, 'H')).toBe([
            '@id=0',
            '@slug=string',
            '@rest=string',
            'DELETE {{H}}/todos/{{id}}/{{slug}}/{{rest}}',
            'Accept: application/json',
            '',
            '###',
            '',
        ].join('\n'));
    });

    it('a POST, PUT or PATCH gets a JSON body to fill in', () => {
        expect(requestText({ method: 'POST', route: '/todos' }, 'H')).toBe([
            'POST {{H}}/todos',
            'Content-Type: application/json',
            'Accept: application/json',
            '',
            '{',
            '  //Todo',
            '}',
            '',
            '###',
            '',
        ].join('\n'));
    });

    it('a new file starts with the host variable; an existing one gets the request at its end', () => {
        const request = requestText({ method: 'GET', route: '/' }, 'App_HostAddress');
        expect(addRequest(undefined, request, 'App_HostAddress', 'http://localhost:5094', false))
            .toBe(`@App_HostAddress = http://localhost:5094\n\n${request}`);
        expect(addRequest('@App_HostAddress = http://x\n\nGET {{App_HostAddress}}/a\n\n###\n\n\n', request, 'App_HostAddress', 'http://y', false))
            .toBe(`@App_HostAddress = http://x\n\nGET {{App_HostAddress}}/a\n\n###\n\n${request}`);
    });

    it('an existing file without the host variable gets it at the top, unless an environment defines it', () => {
        const request = requestText({ method: 'GET', route: '/' }, 'H');
        expect(addRequest('GET https://a\n', request, 'H', 'http://h', false)).toBe(`@H = http://h\n\nGET https://a\n\n${request}`);
        expect(addRequest('GET https://a\n', request, 'H', 'http://h', true)).toBe(`GET https://a\n\n${request}`);
        expect(addRequest(undefined, request, 'H', 'http://h', true)).toBe(request);
    });

    it('the host address: the first URL of the first Project profile in launchSettings.json', () => {
        const settings = JSON.stringify({ profiles: {
            IIS: { commandName: 'IISExpress' },
            https: { commandName: 'Project', applicationUrl: 'https://localhost:7001;http://localhost:5001' },
        } });
        expect(hostAddressOf(settings)).toBe('https://localhost:7001');
        expect(hostAddressOf(undefined)).toBe('http://localhost:5000');
    });
});
