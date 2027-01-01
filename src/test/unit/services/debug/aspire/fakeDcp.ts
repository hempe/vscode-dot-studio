import * as http from 'http';
import * as net from 'net';
import { randomBytes } from 'crypto';
import { encodeFrame, FrameReader, OPCODE } from '../../../../../services/debug/aspire/ide/webSocket';

/**
 * A fake AppHost (DCP's side of Aspire's IDE execution protocol) for tests against the real endpoint on a local port: HTTP requests with
 * the headers DCP sends, and a raw WebSocket client (masked frames, as a client sends them) for the notifications.
 */

export const DCP_ID = 'abcdef123456';

/** Where the endpoint listens and its token */
export interface EndpointAddress { port: number; token: string }

export interface Reply { status: number; headers: http.IncomingHttpHeaders; body: string }

/** A request as DCP makes it (bearer token, instance ID), unless `headers` overrides them */
export function send(endpoint: EndpointAddress, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Reply> {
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
export class FakeDcpSocket {
    readonly lines: string[] = [];
    readonly frames: Array<{ opcode: number; payload: Buffer }> = [];
    private readonly reader = new FrameReader();

    private constructor(readonly socket: net.Socket, readonly handshake: string) { }

    static connect(endpoint: EndpointAddress, version = '2025-10-01', token = endpoint.token): Promise<FakeDcpSocket> {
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

export const until = async (condition: () => boolean, ms = 3000) => {
    const deadline = Date.now() + ms;
    while (!condition()) {
        if (Date.now() > deadline) {
            throw new Error('timed out');
        }
        await new Promise(resolve => setTimeout(resolve, 10));
    }
};

