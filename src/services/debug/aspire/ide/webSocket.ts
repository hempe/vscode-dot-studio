import { createHash } from 'crypto';
import type { IncomingMessage } from 'http';
import type { Duplex } from 'stream';

/**
 * The server side of a WebSocket (RFC 6455), as much as the IDE execution protocol needs: the IDE sends text lines, answers pings with
 * pongs (protocol 2024-04-23) and closes with a Close frame. What DCP sends besides pings and Close is read and dropped.
 */

const ACCEPT_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export const OPCODE = { continuation: 0x0, text: 0x1, binary: 0x2, close: 0x8, ping: 0x9, pong: 0xa } as const;

/** Sec-WebSocket-Accept for a client's Sec-WebSocket-Key */
export function acceptKey(key: string): string {
    return createHash('sha1').update(key + ACCEPT_GUID).digest('base64');
}

/** A whole, unmasked frame (a server never masks) */
export function encodeFrame(opcode: number, payload: Buffer = Buffer.alloc(0)): Buffer {
    const length = payload.length;
    const header = length < 126 ? Buffer.alloc(2) : length < 0x10000 ? Buffer.alloc(4) : Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    if (length < 126) {
        header[1] = length;
    } else if (length < 0x10000) {
        header[1] = 126;
        header.writeUInt16BE(length, 2);
    } else {
        header[1] = 127;
        header.writeBigUInt64BE(BigInt(length), 2);
    }
    return Buffer.concat([header, payload]);
}

export interface Frame {
    fin: boolean;
    opcode: number;
    payload: Buffer;
}

/** Cuts frames out of the bytes as they come (a frame may span chunks, a chunk may hold several), unmasking the client's */
export class FrameReader {
    private buffer: Buffer = Buffer.alloc(0);

    push(chunk: Buffer): Frame[] {
        this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
        const frames: Frame[] = [];
        for (;;) {
            const frame = this.next();
            if (!frame) {
                return frames;
            }
            frames.push(frame);
        }
    }

    private next(): Frame | undefined {
        const data = this.buffer;
        if (data.length < 2) {
            return undefined;
        }
        const masked = (data[1] & 0x80) !== 0;
        let length = data[1] & 0x7f;
        let offset = 2;
        if (length === 126) {
            if (data.length < 4) {
                return undefined;
            }
            length = data.readUInt16BE(2);
            offset = 4;
        } else if (length === 127) {
            if (data.length < 10) {
                return undefined;
            }
            length = Number(data.readBigUInt64BE(2));
            offset = 10;
        }
        const maskOffset = offset;
        if (masked) {
            offset += 4;
        }
        if (data.length < offset + length) {
            return undefined;
        }
        const payload = Buffer.from(data.subarray(offset, offset + length));
        if (masked) {
            for (let i = 0; i < payload.length; i++) {
                payload[i] ^= data[maskOffset + (i % 4)];
            }
        }
        this.buffer = data.subarray(offset + length);
        return { fin: (data[0] & 0x80) !== 0, opcode: data[0] & 0x0f, payload };
    }
}

/** A connection after the upgrade */
export class ServerWebSocket {
    private readonly reader = new FrameReader();
    private closeSent = false;
    private closed = false;
    private readonly closeListeners: Array<() => void> = [];

    /** `head`: the bytes that came with the upgrade request (the first frames, when the client did not wait for the answer) */
    constructor(private readonly socket: Duplex, head?: Buffer) {
        socket.on('data', (chunk: Buffer) => this.receive(chunk));
        // The other side went away without a Close frame: end ours too (a half-open socket would keep the server from closing)
        socket.on('end', () => {
            socket.end();
            this.ended();
        });
        socket.on('close', () => this.ended());
        socket.on('error', () => this.ended());
        if (head?.length) {
            this.receive(head);
        }
    }

    get isOpen(): boolean {
        return !this.closed && !this.closeSent;
    }

    sendText(text: string): void {
        if (this.isOpen) {
            this.socket.write(encodeFrame(OPCODE.text, Buffer.from(text, 'utf8')));
        }
    }

    /** Sends the Close frame (1000: normal) and ends the connection once the other side answers, or at once when it is gone */
    close(code = 1000, reason = ''): void {
        if (this.closed) {
            return;
        }
        if (!this.closeSent) {
            this.closeSent = true;
            const reasonBytes = Buffer.from(reason, 'utf8');
            const payload = Buffer.alloc(2 + reasonBytes.length);
            payload.writeUInt16BE(code, 0);
            reasonBytes.copy(payload, 2);
            this.socket.write(encodeFrame(OPCODE.close, payload));
        }
        // The other side answers with its Close; one that does not is cut off
        setTimeout(() => this.socket.destroy(), 1000).unref?.();
    }

    onClose(listener: () => void): void {
        this.closeListeners.push(listener);
    }

    private receive(chunk: Buffer): void {
        for (const frame of this.reader.push(chunk)) {
            if (frame.opcode === OPCODE.ping) {
                if (!this.closed) {
                    this.socket.write(encodeFrame(OPCODE.pong, frame.payload));
                }
            } else if (frame.opcode === OPCODE.close) {
                if (!this.closeSent) {
                    this.closeSent = true;
                    this.socket.write(encodeFrame(OPCODE.close, frame.payload.subarray(0, 2)));
                }
                this.socket.end();
                this.ended();
            }
        }
    }

    private ended(): void {
        if (this.closed) {
            return;
        }
        this.closed = true;
        for (const listener of this.closeListeners.splice(0)) {
            listener();
        }
    }
}

/** Answers a WebSocket upgrade request; undefined (and the socket ended with 400) when it is not one */
export function acceptUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): ServerWebSocket | undefined {
    const key = request.headers['sec-websocket-key'];
    if (typeof key !== 'string' || !/websocket/i.test(String(request.headers.upgrade ?? ''))) {
        socket.end('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
        return undefined;
    }
    socket.write([
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${acceptKey(key)}`,
        '', '',
    ].join('\r\n'));
    return new ServerWebSocket(socket, head);
}
