import * as http from 'http';
import * as net from 'net';
import { randomBytes } from 'crypto';
import { IdeSessionEndpoint, RunSessionHandler } from './sessionEndpoint';
import { encodeFrame, FrameReader, OPCODE } from './webSocket';
import type { RunSessionRequest } from './protocol';

/**
 * A fake AppHost (DCP's side of the IDE execution protocol) against the real endpoint on a local port: HTTP requests with the
 * headers DCP sends, and a raw WebSocket client (masked frames, as a client sends them) for the notifications.
 */

const DCP_ID = 'abcdef123456';

class FakeHandler implements RunSessionHandler {
    readonly started: Array<{ runId: string; request: RunSessionRequest }> = [];
    readonly stopped: string[] = [];
    failWith: string | undefined;
    onStart: ((runId: string) => void) | undefined;

    async start(runId: string, request: RunSessionRequest): Promise<void> {
        if (this.failWith) {
            throw new Error(this.failWith);
        }
        this.started.push({ runId, request });
        this.onStart?.(runId);
    }

    stop(runId: string): void {
        this.stopped.push(runId);
    }
}

interface Reply { status: number; headers: http.IncomingHttpHeaders; body: string }

/** A request as DCP makes it (bearer token, instance ID), unless `headers` overrides them */
function send(endpoint: IdeSessionEndpoint, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Reply> {
    return new Promise((resolve, reject) => {
        const request = http.request({
            host: '127.0.0.1', port: endpoint.port, method, path,
            headers: headers ?? { Authorization: `Bearer ${endpoint.token}`, 'Microsoft-Developer-DCP-Instance-ID': DCP_ID, 'Content-Type': 'application/json' },
        }, response => {
            const chunks: Buffer[] = [];
            response.on('data', chunk => chunks.push(chunk));
            response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }));
        });
        request.on('error', reject);
        request.end(body === undefined ? undefined : JSON.stringify(body));
    });
}

/** A WebSocket client as DCP's: subscribes at /run_session/notify and collects the notification lines and control frames */
class FakeDcpSocket {
    readonly lines: string[] = [];
    readonly frames: Array<{ opcode: number; payload: Buffer }> = [];
    private readonly reader = new FrameReader();

    private constructor(readonly socket: net.Socket, readonly handshake: string) { }

    static connect(endpoint: IdeSessionEndpoint, version = '2025-10-01', token = endpoint.token): Promise<FakeDcpSocket> {
        return new Promise((resolve, reject) => {
            const socket = net.connect(endpoint.port, '127.0.0.1', () => {
                socket.write([
                    `GET /run_session/notify?api-version=${version} HTTP/1.1`,
                    `Host: localhost:${endpoint.port}`,
                    'Upgrade: websocket',
                    'Connection: Upgrade',
                    `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}`,
                    'Sec-WebSocket-Version: 13',
                    `Authorization: Bearer ${token}`,
                    `Microsoft-Developer-DCP-Instance-ID: ${DCP_ID}`,
                    '', '',
                ].join('\r\n'));
            });
            let handshake = '';
            let client: FakeDcpSocket | undefined;
            socket.on('data', (chunk: Buffer) => {
                if (client) {
                    client.receive(chunk);
                    return;
                }
                handshake += chunk.toString('latin1');
                const end = handshake.indexOf('\r\n\r\n');
                if (end >= 0) {
                    client = new FakeDcpSocket(socket, handshake.slice(0, end));
                    const rest = Buffer.from(handshake.slice(end + 4), 'latin1');
                    if (rest.length) {
                        client.receive(rest);
                    }
                    resolve(client);
                }
            });
            socket.on('error', reject);
            socket.on('close', () => client ? undefined : resolve(new FakeDcpSocket(socket, handshake)));
        });
    }

    get accepted(): boolean {
        return this.handshake.startsWith('HTTP/1.1 101');
    }

    /** A masked frame, as clients send them */
    send(opcode: number, payload: Buffer): void {
        const mask = randomBytes(4);
        const masked = Buffer.from(payload.map((byte, i) => byte ^ mask[i % 4]));
        const frame = encodeFrame(opcode, masked);
        // encodeFrame writes an unmasked header: set the mask bit and put the key before the payload
        const headerLength = frame.length - masked.length;
        frame[1] |= 0x80;
        this.socket.write(Buffer.concat([frame.subarray(0, headerLength), mask, masked]));
    }

    notifications(): Array<Record<string, unknown>> {
        return this.lines.map(line => JSON.parse(line));
    }

    private receive(chunk: Buffer): void {
        for (const frame of this.reader.push(chunk)) {
            if (frame.opcode === OPCODE.text) {
                this.lines.push(...frame.payload.toString('utf8').split('\n').filter(Boolean));
            } else {
                this.frames.push(frame);
                // As a WebSocket client does: the server's Close is answered with a Close
                if (frame.opcode === OPCODE.close && !this.socket.destroyed) {
                    this.send(OPCODE.close, frame.payload.subarray(0, 2));
                    this.socket.end();
                }
            }
        }
    }
}

const until = async (condition: () => boolean, ms = 3000) => {
    const deadline = Date.now() + ms;
    while (!condition()) {
        if (Date.now() > deadline) {
            throw new Error('timed out');
        }
        await new Promise(resolve => setTimeout(resolve, 10));
    }
};

const RUN = { launch_configurations: [{ type: 'project', project_path: '/repo/Api/Api.csproj', mode: 'Debug', launch_profile: 'https' }], env: [{ name: 'A', value: '1' }], args: ['x'] };

describe('IdeSessionEndpoint', () => {
    let handler: FakeHandler;
    let endpoint: IdeSessionEndpoint;
    const sockets: FakeDcpSocket[] = [];
    const connect = async (version?: string, token?: string) => {
        const socket = await FakeDcpSocket.connect(endpoint, version, token);
        sockets.push(socket);
        return socket;
    };

    beforeEach(async () => {
        handler = new FakeHandler();
        endpoint = await IdeSessionEndpoint.start(handler);
    });

    afterEach(async () => {
        sockets.splice(0).forEach(socket => socket.socket.destroy());
        await endpoint.dispose();
    });

    it('gives the AppHost DEBUG_SESSION_PORT as localhost:<port> (what Aspire parses), the token, the capabilities and Debug', () => {
        expect(endpoint.environment()).toEqual({
            DEBUG_SESSION_PORT: `localhost:${endpoint.port}`,
            DEBUG_SESSION_TOKEN: endpoint.token,
            DEBUG_SESSION_INFO: '{"protocols_supported":["2024-03-03","2024-04-23","2025-10-01"],"supported_launch_configurations":["project"]}',
            DEBUG_SESSION_RUN_MODE: 'Debug',
        });
    });

    it('answers /info with the protocols and launch configurations', async () => {
        const reply = await send(endpoint, 'GET', '/info');
        expect(reply.status).toBe(200);
        expect(JSON.parse(reply.body)).toEqual({ protocols_supported: ['2024-03-03', '2024-04-23', '2025-10-01'], supported_launch_configurations: ['project'] });
    });

    it.each([
        ['no headers', {}],
        ['no DCP instance ID', { Authorization: 'Bearer x' }],
        ['a wrong token', { Authorization: 'Bearer wrong', 'Microsoft-Developer-DCP-Instance-ID': DCP_ID }],
        ['another scheme', { Authorization: 'Basic abc', 'Microsoft-Developer-DCP-Instance-ID': DCP_ID }],
    ])('refuses a request with %s (401, an error body)', async (_, headers) => {
        const reply = await send(endpoint, 'PUT', '/run_session?api-version=2025-10-01', RUN, headers as Record<string, string>);
        expect(reply.status).toBe(401);
        expect(JSON.parse(reply.body).error.code).toMatch(/MissingHeaders|InvalidToken/);
        expect(handler.started).toHaveLength(0);
    });

    it('PUT /run_session starts the run with the parsed request and answers 201 with its Location', async () => {
        const reply = await send(endpoint, 'PUT', '/run_session?api-version=2025-10-01', RUN);
        expect(reply.status).toBe(201);
        expect(handler.started).toHaveLength(1);
        const { runId, request } = handler.started[0];
        expect(reply.headers.location).toBe(`http://localhost:${endpoint.port}/run_session/${runId}`);
        expect(request).toEqual({ launch: { type: 'project', project_path: '/repo/Api/Api.csproj', mode: 'Debug', launch_profile: 'https' }, env: [{ name: 'A', value: '1' }], args: ['x'] });
        expect(endpoint.activeRuns).toEqual([runId]);
    });

    it('a run that could not start: 500 with the handler\'s message, and it is not kept', async () => {
        handler.failWith = 'The build of Api failed';
        const reply = await send(endpoint, 'PUT', '/run_session?api-version=2025-10-01', RUN);
        expect(reply.status).toBe(500);
        expect(JSON.parse(reply.body).error).toEqual({ code: 'DebugSessionFailed', message: 'The build of Api failed' });
        expect(endpoint.activeRuns).toEqual([]);
    });

    it('a run that ended while starting: 409', async () => {
        handler.onStart = runId => endpoint.ended(runId, 1);
        const reply = await send(endpoint, 'PUT', '/run_session?api-version=2025-10-01', RUN);
        expect(reply.status).toBe(409);
    });

    it('refuses a launch configuration it does not run (python) with 400, and an old protocol with 400', async () => {
        const python = await send(endpoint, 'PUT', '/run_session?api-version=2025-10-01', { launch_configurations: [{ type: 'python', program_path: 'a.py' }] });
        expect(python.status).toBe(400);
        expect(JSON.parse(python.body).error.code).toBe('UnsupportedLaunchConfiguration');
        const old = await send(endpoint, 'PUT', '/run_session?api-version=2023-01-01', RUN);
        expect(old.status).toBe(400);
        expect(handler.started).toHaveLength(0);
    });

    it('refuses a body that is not JSON with 400', async () => {
        const reply = await new Promise<number>((resolve, reject) => {
            const request = http.request({ host: '127.0.0.1', port: endpoint.port, method: 'PUT', path: '/run_session',
                headers: { Authorization: `Bearer ${endpoint.token}`, 'Microsoft-Developer-DCP-Instance-ID': DCP_ID } }, response => {
                response.resume();
                resolve(response.statusCode ?? 0);
            });
            request.on('error', reject);
            request.end('{not json');
        });
        expect(reply).toBe(400);
    });

    it('DELETE /run_session/<id> stops a started run (200); an unknown one is 204', async () => {
        await send(endpoint, 'PUT', '/run_session?api-version=2025-10-01', RUN);
        const { runId } = handler.started[0];
        expect((await send(endpoint, 'DELETE', `/run_session/${runId}?api-version=2025-10-01`)).status).toBe(200);
        expect(handler.stopped).toEqual([runId]);
        expect((await send(endpoint, 'DELETE', '/run_session/run-unknown?api-version=2025-10-01')).status).toBe(204);
        expect(handler.stopped).toEqual([runId]);
    });

    it('sends notifications over the WebSocket as JSON lines: processRestarted, serviceLogs, sessionTerminated once', async () => {
        const dcp = await connect();
        expect(dcp.accepted).toBe(true);
        await send(endpoint, 'PUT', '/run_session?api-version=2025-10-01', RUN);
        const { runId } = handler.started[0];
        endpoint.notify({ notification_type: 'processRestarted', session_id: runId, pid: 4242 });
        endpoint.notify({ notification_type: 'serviceLogs', session_id: runId, is_std_err: false, log_message: 'Now listening on: http://localhost:5000' });
        endpoint.ended(runId, 0);
        endpoint.ended(runId, 0);
        await until(() => dcp.lines.length >= 3);
        expect(dcp.notifications()).toEqual([
            { notification_type: 'processRestarted', session_id: runId, pid: 4242 },
            { notification_type: 'serviceLogs', session_id: runId, is_std_err: false, log_message: 'Now listening on: http://localhost:5000' },
            { notification_type: 'sessionTerminated', session_id: runId, exit_code: 0 },
        ]);
        expect(endpoint.activeRuns).toEqual([]);
    });

    it('keeps notifications sent before DCP subscribed and delivers them when it does', async () => {
        endpoint.notify({ notification_type: 'processRestarted', session_id: 'run-early', pid: 1 });
        const dcp = await connect();
        await until(() => dcp.lines.length >= 1);
        expect(dcp.notifications()).toEqual([{ notification_type: 'processRestarted', session_id: 'run-early', pid: 1 }]);
    });

    it('does not send sessionMessage to a DCP that speaks 2024-04-23', async () => {
        const dcp = await connect('2024-04-23');
        endpoint.notify({ notification_type: 'sessionMessage', session_id: 'run-1', level: 'error', message: 'x', code: 'E' });
        endpoint.notify({ notification_type: 'processRestarted', session_id: 'run-1', pid: 2 });
        await until(() => dcp.lines.length >= 1);
        expect(dcp.notifications()).toEqual([{ notification_type: 'processRestarted', session_id: 'run-1', pid: 2 }]);
    });

    it('answers a ping with a pong carrying the same bytes (protocol 2024-04-23)', async () => {
        const dcp = await connect('2024-04-23');
        dcp.send(OPCODE.ping, Buffer.from('are you there'));
        await until(() => dcp.frames.some(frame => frame.opcode === OPCODE.pong));
        expect(dcp.frames.find(frame => frame.opcode === OPCODE.pong)?.payload.toString()).toBe('are you there');
    });

    it('refuses a WebSocket subscription without the token', async () => {
        const dcp = await connect('2025-10-01', 'wrong');
        expect(dcp.accepted).toBe(false);
        expect(dcp.handshake).toMatch(/^HTTP\/1\.1 401/);
    });

    it('answers DCP\'s Close and stops sending to that socket; a new subscription gets what came in between', async () => {
        const first = await connect();
        first.send(OPCODE.close, Buffer.from([0x03, 0xe8]));
        await until(() => first.frames.some(frame => frame.opcode === OPCODE.close));
        endpoint.notify({ notification_type: 'processRestarted', session_id: 'run-1', pid: 3 });
        const second = await connect();
        await until(() => second.lines.length >= 1);
        expect(first.lines).toEqual([]);
        expect(second.notifications()).toEqual([{ notification_type: 'processRestarted', session_id: 'run-1', pid: 3 }]);
    });

    it('dispose sends DCP a Close frame (1000) and closes the port', async () => {
        const dcp = await connect();
        await endpoint.dispose();
        await until(() => dcp.frames.some(frame => frame.opcode === OPCODE.close));
        expect(dcp.frames.find(frame => frame.opcode === OPCODE.close)?.payload.readUInt16BE(0)).toBe(1000);
        await expect(send(endpoint, 'GET', '/info')).rejects.toThrow();
    });
});

describe('FrameReader', () => {
    it('reads frames split across chunks and several in one chunk, with 16- and 64-bit lengths', () => {
        const small = encodeFrame(OPCODE.text, Buffer.from('hi'));
        const medium = encodeFrame(OPCODE.text, Buffer.alloc(300, 'm'));
        const large = encodeFrame(OPCODE.binary, Buffer.alloc(70000, 'l'));
        const all = Buffer.concat([small, medium, large]);
        const reader = new FrameReader();
        const frames = [...reader.push(all.subarray(0, 5)), ...reader.push(all.subarray(5, 400)), ...reader.push(all.subarray(400))];
        expect(frames.map(frame => [frame.opcode, frame.payload.length])).toEqual([[OPCODE.text, 2], [OPCODE.text, 300], [OPCODE.binary, 70000]]);
    });
});
