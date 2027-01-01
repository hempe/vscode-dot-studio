import * as http from 'http';
import { randomBytes, timingSafeEqual } from 'crypto';
import type { Duplex } from 'stream';
import { checkApiVersion, ErrorDetail, notificationLine, parseRunSessionRequest, PROTOCOL_VERSIONS, RunSessionNotification, RunSessionRequest, sessionInfo } from './protocol';
import { acceptUpgrade, ServerWebSocket } from './webSocket';

/**
 * The IDE session endpoint of Aspire's IDE execution protocol (protocol.ts): an HTTP server on localhost that DCP, the AppHost's
 * orchestrator, calls to run each project resource, and the WebSocket on which the runs' process IDs, output and ends go back.
 * No VS Code here: what a run does is the handler's (serviceDebugging.ts starts a debug session).
 *
 * Plain HTTP with the bearer token on 127.0.0.1: the spec makes TLS optional (DEBUG_SESSION_SERVER_CERTIFICATE); the token is what
 * keeps other local processes out, as with TLS.
 */

export interface RunSessionHandler {
    /** Starts the run; resolves once it is started, rejects with what went wrong (DCP shows the message in the AppHost's log) */
    start(runId: string, request: RunSessionRequest): Promise<void>;
    /** Stops a started run (DELETE); its end is reported with `ended` */
    stop(runId: string): void;
}

export interface EndpointOptions {
    /** Writes what happens (the extension's log) */
    log?: (message: string) => void;
    /** DEBUG_SESSION_RUN_MODE for the AppHost: `Debug` (F5) */
    runMode?: 'Debug' | 'NoDebug';
}

const MAX_BODY = 16 * 1024 * 1024;
const MAX_PENDING = 10000;

export class IdeSessionEndpoint {
    /** The runs started and not ended */
    private readonly runs = new Set<string>();
    private readonly sockets = new Map<ServerWebSocket, string>();
    /** Notifications while no WebSocket is open (DCP subscribes before the first run, and again after a lost connection) */
    private pending: RunSessionNotification[] = [];
    private disposed = false;

    private constructor(
        private readonly server: http.Server,
        readonly port: number,
        readonly token: string,
        private readonly options: EndpointOptions,
    ) { }

    static start(handler: RunSessionHandler, options: EndpointOptions = {}): Promise<IdeSessionEndpoint> {
        const token = randomBytes(32).toString('hex');
        return new Promise((resolve, reject) => {
            let endpoint: IdeSessionEndpoint | undefined;
            const server = http.createServer((request, response) => {
                if (endpoint) {
                    void endpoint.handle(handler, request, response);
                } else {
                    response.writeHead(503).end();
                }
            });
            server.on('upgrade', (request, socket, head) => endpoint ? endpoint.upgrade(request, socket, head) : socket.destroy());
            server.on('error', reject);
            server.listen(0, '127.0.0.1', () => {
                const address = server.address();
                if (!address || typeof address === 'string') {
                    server.close();
                    reject(new Error('The IDE session endpoint got no port'));
                    return;
                }
                endpoint = new IdeSessionEndpoint(server, address.port, token, options);
                resolve(endpoint);
            });
        });
    }

    /**
     * What the AppHost needs to find the endpoint: DEBUG_SESSION_PORT as `localhost:<port>` (what Aspire reads, DashboardEventHandlers;
     * the spec's "port" alone makes the AppHost fail), the token, the capabilities and the run mode
     */
    environment(): Record<string, string> {
        return {
            DEBUG_SESSION_PORT: `localhost:${this.port}`,
            DEBUG_SESSION_TOKEN: this.token,
            DEBUG_SESSION_INFO: JSON.stringify(sessionInfo()),
            DEBUG_SESSION_RUN_MODE: this.options.runMode ?? 'Debug',
        };
    }

    /** The runs started and not ended */
    get activeRuns(): string[] {
        return [...this.runs];
    }

    /** Sends a notification to DCP (kept until a WebSocket is open) */
    notify(notification: RunSessionNotification): void {
        const open = [...this.sockets].filter(([socket]) => socket.isOpen);
        if (open.length === 0) {
            if (!this.disposed) {
                // A service's output while DCP is away is kept up to a limit (the oldest go first)
                this.pending.push(notification);
                this.pending.splice(0, this.pending.length - MAX_PENDING);
            }
            return;
        }
        for (const [socket, version] of open) {
            const line = notificationLine(notification, version);
            if (line) {
                socket.sendText(line);
            }
        }
    }

    /** A run ended (its process exited or its debug session stopped): `sessionTerminated`, once */
    ended(runId: string, exitCode?: number): void {
        if (!this.runs.delete(runId)) {
            return;
        }
        this.notify({ notification_type: 'sessionTerminated', session_id: runId, ...(exitCode !== undefined && { exit_code: exitCode }) });
    }

    /** Closes the WebSockets (Close frame) and the server */
    async dispose(): Promise<void> {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        for (const socket of this.sockets.keys()) {
            socket.close(1000, 'The IDE session ended');
        }
        this.sockets.clear();
        await new Promise<void>(resolve => {
            this.server.close(() => resolve());
            this.server.closeAllConnections?.();
        });
    }

    private log(message: string): void {
        this.options.log?.(message);
    }

    /** The bearer token and the DCP instance header every request has to carry; the refusal, or undefined when they are right */
    private refusal(request: http.IncomingMessage): ErrorDetail | undefined {
        const authorization = request.headers.authorization;
        const instance = request.headers['microsoft-developer-dcp-instance-id'];
        if (!authorization || !instance) {
            return { code: 'MissingHeaders', message: 'The Authorization and Microsoft-Developer-DCP-Instance-ID headers are required.' };
        }
        const match = /^Bearer (.+)$/.exec(authorization);
        const given = Buffer.from(match?.[1] ?? '');
        const expected = Buffer.from(this.token);
        if (!match || given.length !== expected.length || !timingSafeEqual(given, expected)) {
            return { code: 'InvalidToken', message: 'The bearer token is missing or wrong.' };
        }
        return undefined;
    }

    private async handle(handler: RunSessionHandler, request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
        const url = new URL(request.url ?? '/', 'http://localhost');
        const reply = (status: number, body?: unknown, headers: Record<string, string> = {}) => {
            if (body === undefined) {
                response.writeHead(status, headers).end();
            } else {
                response.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(body));
            }
        };
        const refusal = this.refusal(request);
        if (refusal) {
            reply(401, { error: refusal });
            return;
        }
        try {
            if (request.method === 'GET' && url.pathname === '/info') {
                reply(200, sessionInfo());
                return;
            }
            const version = checkApiVersion(url.searchParams.get('api-version'));
            if (!version.ok) {
                reply(version.status, { error: version.error });
                return;
            }
            if (request.method === 'PUT' && url.pathname === '/run_session') {
                await this.startRun(handler, request, reply);
                return;
            }
            const stop = /^\/run_session\/([^/]+)$/.exec(url.pathname);
            if (request.method === 'DELETE' && stop && stop[1] !== 'notify') {
                const runId = decodeURIComponent(stop[1]);
                if (!this.runs.has(runId)) {
                    reply(204);
                    return;
                }
                this.log(`DELETE run session ${runId}`);
                reply(200);
                handler.stop(runId);
                return;
            }
            reply(404, { error: { code: 'NotFound', message: `${request.method} ${url.pathname} is not part of the IDE session endpoint.` } });
        } catch (error) {
            this.log(`Request ${request.method} ${url.pathname} failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
            if (!response.headersSent) {
                reply(500, { error: { code: 'UnexpectedError', message: error instanceof Error ? error.message : String(error) } });
            }
        }
    }

    private async startRun(handler: RunSessionHandler, request: http.IncomingMessage, reply: (status: number, body?: unknown, headers?: Record<string, string>) => void): Promise<void> {
        let body: unknown;
        try {
            body = JSON.parse(await readBody(request));
        } catch {
            reply(400, { error: { code: 'InvalidJson', message: 'The run session request is not valid JSON.' } });
            return;
        }
        const parsed = parseRunSessionRequest(body);
        if (!parsed.ok) {
            this.log(`Run session refused: ${parsed.error.message}`);
            reply(parsed.status, { error: parsed.error });
            return;
        }
        const runId = `run-${randomBytes(8).toString('hex')}`;
        this.runs.add(runId);
        this.log(`PUT run session ${runId}: ${parsed.value.launch.project_path} (${parsed.value.launch.mode ?? 'Debug'})`);
        try {
            await handler.start(runId, parsed.value);
        } catch (error) {
            this.runs.delete(runId);
            const message = error instanceof Error ? error.message : String(error);
            this.log(`Run session ${runId} failed: ${message}`);
            reply(500, { error: { code: 'DebugSessionFailed', message } });
            return;
        }
        if (!this.runs.has(runId)) {
            // Ended while it was starting (DELETE, or the process exited at once)
            reply(409, { error: { code: 'RunSessionTerminated', message: `Run session ${runId} ended while it was starting.` } });
            return;
        }
        reply(201, undefined, { Location: `http://localhost:${this.port}/run_session/${runId}` });
    }

    private upgrade(request: http.IncomingMessage, socket: Duplex, head: Buffer): void {
        const url = new URL(request.url ?? '/', 'http://localhost');
        if (url.pathname !== '/run_session/notify' || this.disposed) {
            socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
            return;
        }
        if (this.refusal(request)) {
            socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
            return;
        }
        const version = checkApiVersion(url.searchParams.get('api-version'));
        if (!version.ok) {
            socket.end('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
            return;
        }
        const webSocket = acceptUpgrade(request, socket, head);
        if (!webSocket) {
            return;
        }
        this.log(`DCP subscribed to notifications (protocol ${version.value}, newest ours ${PROTOCOL_VERSIONS[PROTOCOL_VERSIONS.length - 1]})`);
        this.sockets.set(webSocket, version.value);
        webSocket.onClose(() => this.sockets.delete(webSocket));
        const pending = this.pending;
        this.pending = [];
        for (const notification of pending) {
            this.notify(notification);
        }
    }
}

function readBody(request: http.IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        request.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_BODY) {
                reject(new Error('The request body is too large'));
                request.destroy();
                return;
            }
            chunks.push(chunk);
        });
        request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        request.on('error', reject);
    });
}
