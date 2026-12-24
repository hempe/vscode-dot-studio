#!/usr/bin/env node
// A NuGet credential plugin for the tests (unit tests and checks), speaking NuGet's plugin protocol (JSON lines over stdin/stdout,
// https://learn.microsoft.com/nuget/reference/extensibility/nuget-cross-platform-plugins) like the Azure Artifacts Credential
// Provider: it sends its own Handshake, sends Progress before it answers GetAuthenticationCredentials, and claims Authentication.
// Copied as an executable `nuget-plugin-fake` and named in NUGET_PLUGIN_PATHS, `dotnet restore` uses it too.
// Set through the environment:
//   FAKE_PLUGIN_MODE      token (default): credentials for any source; none: NotFound; noclaim: claims nothing; silent: never answers
//                         GetAuthenticationCredentials; signin: NotFound without prompting until an interactive request, which
//                         sends the device code message (a Log request) and creates FAKE_PLUGIN_SIGNED_IN
//   FAKE_PLUGIN_USER, FAKE_PLUGIN_TOKEN   the credentials (fake / provider-token)
//   FAKE_PLUGIN_SIGNED_IN  the file that says "signed in" (mode signin)
//   FAKE_PLUGIN_LOG       a file that gets one JSON line per message received
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const env = process.env;
const mode = env.FAKE_PLUGIN_MODE || 'token';
const user = env.FAKE_PLUGIN_USER || 'fake';
const token = env.FAKE_PLUGIN_TOKEN || 'provider-token';
let id = 0;

const send = message => process.stdout.write(`${JSON.stringify(message)}\n`);
const respond = (request, payload) => send({ RequestId: request.RequestId, Type: 'Response', Method: request.Method, Payload: payload });
const record = message => { if (env.FAKE_PLUGIN_LOG) appendFileSync(env.FAKE_PLUGIN_LOG, `${JSON.stringify({ Type: message.Type, Method: message.Method, Payload: message.Payload })}\n`); };
const credentials = request => respond(request, { ResponseCode: 'Success', Username: user, Password: token, AuthenticationTypes: ['Basic'] });
const notFound = request => respond(request, { ResponseCode: 'NotFound' });

if (!process.argv.includes('-Plugin')) {
    console.log('A fake NuGet credential plugin: run it with -Plugin');
    process.exit(0);
}

send({ RequestId: `plugin-${++id}`, Type: 'Request', Method: 'Handshake', Payload: { ProtocolVersion: '2.0.0', MinimumProtocolVersion: '1.0.0' } });

createInterface({ input: process.stdin }).on('line', line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    record(message);
    if (message.Type !== 'Request') return;
    switch (message.Method) {
        case 'Handshake': return respond(message, { ResponseCode: 'Success', ProtocolVersion: '2.0.0' });
        case 'Initialize': case 'MonitorNuGetProcessExit': case 'SetLogLevel': return respond(message, { ResponseCode: 'Success' });
        case 'GetOperationClaims': return respond(message, { ResponseCode: 'Success', Claims: mode === 'noclaim' ? [] : ['Authentication'] });
        case 'Close': return process.exit(0);
        case 'GetAuthenticationCredentials': {
            send({ RequestId: message.RequestId, Type: 'Progress', Method: message.Method, Payload: { Percentage: 0.5 } });
            if (mode === 'silent') return;
            if (mode === 'none') return notFound(message);
            if (mode === 'signin') {
                if (env.FAKE_PLUGIN_SIGNED_IN && existsSync(env.FAKE_PLUGIN_SIGNED_IN)) return credentials(message);
                if (message.Payload?.IsNonInteractive) return notFound(message);
                send({ RequestId: `plugin-${++id}`, Type: 'Request', Method: 'Log', Payload: { LogLevel: 'Minimal', Message: 'To sign in, use a web browser to open the page https://microsoft.com/devicelogin and enter the code FAKE1234 to authenticate.' } });
                if (env.FAKE_PLUGIN_SIGNED_IN) writeFileSync(env.FAKE_PLUGIN_SIGNED_IN, 'yes');
                return setTimeout(() => credentials(message), 300);
            }
            return credentials(message);
        }
        default: return respond(message, { ResponseCode: 'NotFound' });
    }
});
