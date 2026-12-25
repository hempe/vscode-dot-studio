// The contract between a webview and its provider: every message type of the webview's union reaches a handler (finding #15)
import { expect, it, vi } from "vitest";

import { act } from '@testing-library/react';
import { setLogSink } from '../../../core/logger';
import { MessageSchema, parseMessage } from '../../../types/messageSchema';

type Message = { readonly type: string };

/**
 * One message per type of the union `M`, and how the test sees that it reached its handler. A type missing here is a
 * compile error, so a new message needs its handler and its line.
 */
export type Contract<M extends Message, Receiver> = {
    readonly [K in M['type']]: {
        readonly message: Extract<M, { readonly type: K }>;
        reached(receiver: Receiver): boolean;
    };
};

/** A provider that took its webview, ready for a message */
export interface Opened<Receiver> {
    /** What `reached` gets: the provider, its fake view, ... */
    readonly receiver: Receiver;
    /** Hands the provider a message as the webview posts it */
    send(message: unknown): unknown;
    /** What the provider has posted to the webview so far */
    posted(): readonly unknown[];
}

export interface ContractOptions<M extends Message, Receiver> {
    readonly contract: Contract<M, Receiver>;
    /** A provider with its webview, its start done (what it loads when it opens does not count) */
    open(): Promise<Opened<Receiver>>;
    /** A message of another webview (or an older one): the provider logs it and does nothing */
    readonly foreign: Message;
    /** The provider's log line for a message it does not know (its `default:` branch); by default "Unknown message" */
    readonly unknown?: RegExp;
}

/** The log lines while `run` runs */
export async function logged(run: () => unknown): Promise<string[]> {
    const lines: string[] = [];
    const push = (line: string) => { lines.push(line); };
    setLogSink({ trace: push, debug: push, info: push, warn: push, error: push });
    try {
        await run();
    } finally {
        setLogSink(undefined);
    }
    return lines;
}

/**
 * Sends every message of the contract to a fresh provider (one test per type): none ends in the `default:` branch,
 * each reaches its handler. A message of another webview is logged as unknown and answered with nothing.
 * Call it inside a `describe`.
 */
export function contractTest<M extends Message, Receiver>(options: ContractOptions<M, Receiver>): void {
    const unknown = options.unknown ?? /Unknown message/;
    const types = Object.keys(options.contract) as M['type'][];

    it.each(types)('%s reaches its handler', async type => {
        const { receiver, send } = await options.open();
        const entry = options.contract[type];
        const lines = await logged(() => send(entry.message));
        expect(lines.filter(line => unknown.test(line))).toEqual([]);
        expect(entry.reached(receiver)).toBe(true);
    });

    it(`a message of another webview (${options.foreign.type}) is logged and ignored`, async () => {
        const { send, posted } = await options.open();
        const before = posted().length;
        const lines = await logged(() => send(options.foreign));
        expect(lines.some(line => unknown.test(line) && line.includes(options.foreign.type))).toBe(true);
        expect(posted().slice(before)).toEqual([]);
    });
}

/** One message per type of the union `M`: a type missing here is a compile error */
export type Samples<M extends Message> = { readonly [K in M['type']]: Extract<M, { readonly type: K }> };

/** The messages of a provider's contract, for `requestContract` */
export function samplesOf<M extends Message, Receiver>(contract: Contract<M, Receiver>): Samples<M> {
    return Object.fromEntries(Object.entries(contract).map(([type, entry]) => [type, (entry as { message: unknown }).message])) as Samples<M>;
}

/**
 * Webview → extension: the contract's schema (what the provider lets through to its switch, whose `assertNever` makes a
 * missing case a compile error) takes every message of the page's union, and refuses an unknown type or a field of the
 * wrong kind. Call it inside a `describe`.
 */
export function requestContract<M extends Message>(schema: MessageSchema<M>, samples: Samples<M>): void {
    const types = Object.keys(samples) as M['type'][];

    it.each(types)('%s passes the contract', type => {
        expect(parseMessage(samples[type], schema)).toEqual({ message: samples[type] });
    });

    it('a field of the wrong kind, a missing one or a type the page does not send is refused', () => {
        const wrong = Symbol('wrong kind');
        for (const type of types) {
            const sample = samples[type] as unknown as Record<string, unknown>;
            for (const field of Object.keys(sample).filter(key => key !== 'type')) {
                const check = (schema[type] as Record<string, (value: unknown) => boolean>)[field];
                if (check(wrong)) {
                    continue; // a field the contract leaves to the handler (is.unknown)
                }
                expect(parseMessage({ ...sample, [field]: wrong }, schema).problem).toContain(`field ${field} `);
                if (!check(undefined)) {
                    const { [field]: _left, ...without } = sample;
                    expect(parseMessage(without, schema).problem).toContain(`field ${field} `);
                }
            }
        }
        expect(parseMessage({ type: 'sentByNoPage', payload: {} }, schema).problem).toBe('Unknown message type: sentByNoPage');
    });
}

/**
 * Extension → webview: the page (`open` renders it) takes every message of its union without an error. That it has a
 * handler for each type is checked by the compiler (useHostMessages); this sees that the handlers run on what the host sends.
 */
export function pageContract<M extends Message>(samples: Samples<M>, open: () => void): void {
    it.each(Object.keys(samples))('%s is taken by the page', type => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            open();
            act(() => { window.dispatchEvent(new MessageEvent('message', { data: samples[type as M['type']] })); });
            expect(errors).not.toHaveBeenCalled();
        } finally {
            errors.mockRestore();
        }
    });
}
