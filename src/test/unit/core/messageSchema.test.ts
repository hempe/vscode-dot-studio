import { Check, MessageSchema, is, parseMessage } from '../../../types/messageSchema';

type Request =
    | { type: 'ready' }
    | { type: 'set'; key: string; value?: number; kind: 'a' | 'b' }
    | { type: 'move'; ids: readonly string[]; target: { id: string; copy?: boolean } };

const schema: MessageSchema<Request> = {
    ready: {},
    set: { key: is.string, value: is.optional(is.number), kind: is.literal('a', 'b') },
    move: { ids: is.array(is.string), target: is.object<{ id: string; copy?: boolean }>({ id: is.string, copy: is.optional(is.boolean) }) },
};

describe('parseMessage', () => {
    it('passes the messages the contract allows', () => {
        const messages: Request[] = [
            { type: 'ready' },
            { type: 'set', key: 'k', kind: 'a' },
            { type: 'set', key: 'k', value: 3, kind: 'b' },
            { type: 'move', ids: ['x', 'y'], target: { id: 't' } },
        ];
        for (const message of messages) {
            expect(parseMessage(message, schema)).toEqual({ message });
        }
    });

    it('takes null for an optional field (JSON) and fields the contract does not list', () => {
        expect(parseMessage({ type: 'set', key: 'k', value: null, kind: 'a', extra: 1 }, schema).message).toBeDefined();
    });

    it('refuses what is not a message', () => {
        for (const value of [undefined, null, 'ready', 3, [], {}, { type: 7 }]) {
            expect(parseMessage(value, schema).problem).toMatch(/Unknown message/);
        }
    });

    it('refuses a type the contract does not have, also one of Object.prototype', () => {
        expect(parseMessage({ type: 'installPackage' }, schema).problem).toBe('Unknown message type: installPackage');
        expect(parseMessage({ type: 'toString' }, schema).problem).toBe('Unknown message type: toString');
    });

    it('refuses a field of the wrong kind and names it', () => {
        expect(parseMessage({ type: 'set', key: 3, kind: 'a' }, schema).problem).toBe('Message set ignored: its field key is not what the contract says');
        expect(parseMessage({ type: 'set', key: 'k', kind: 'c' }, schema).problem).toMatch(/field kind/);
        expect(parseMessage({ type: 'set', key: 'k', value: 'x', kind: 'a' }, schema).problem).toMatch(/field value/);
        expect(parseMessage({ type: 'set', kind: 'a' }, schema).problem).toMatch(/field key/);
        expect(parseMessage({ type: 'move', ids: ['x', 3], target: { id: 't' } }, schema).problem).toMatch(/field ids/);
        expect(parseMessage({ type: 'move', ids: [], target: { copy: true } }, schema).problem).toMatch(/field target/);
        expect(parseMessage({ type: 'move', ids: [], target: null }, schema).problem).toMatch(/field target/);
    });
});

describe('is', () => {
    it('number refuses NaN; record and either', () => {
        expect(is.number(NaN)).toBe(false);
        expect(is.record(is.boolean)({ a: true, b: false })).toBe(true);
        expect(is.record(is.boolean)({ a: 1 })).toBe(false);
        expect(is.either(is.string, is.number)(1)).toBe(true);
        expect(is.either(is.string, is.number)(true)).toBe(false);
    });

    it('variants checks the fields of the variant its key names', () => {
        type Action = { action: 'open'; nodeId: string } | { action: 'rename'; nodeId: string; data: { newName: string } };
        const check = is.variants<Action, 'action'>('action', {
            open: { nodeId: is.string },
            rename: { nodeId: is.string, data: is.object<{ newName: string }>({ newName: is.string }) },
        });
        expect(check({ action: 'open', nodeId: 'n' })).toBe(true);
        expect(check({ action: 'rename', nodeId: 'n', data: { newName: 'x' } })).toBe(true);
        expect(check({ action: 'rename', nodeId: 'n' })).toBe(false);
        expect(check({ action: 'delete', nodeId: 'n' })).toBe(false);
        expect(check({ action: 'constructor', nodeId: 'n' })).toBe(false);
    });

    it('a check stricter than its field, or a missing field or type, does not compile', () => {
        const strict: Check<string> = is.string;
        // @ts-expect-error an optional field needs is.optional: is.string would refuse a message without it
        const optional: Check<string | undefined> = strict;
        // @ts-expect-error a literal check must list every value of the union
        const literal: Check<'a' | 'b'> = is.literal('a');
        // @ts-expect-error the schema lacks the type 'move'
        const missingType: MessageSchema<Request> = { ready: {}, set: schema.set };
        // @ts-expect-error the schema lacks the field kind of 'set'
        const missingField: MessageSchema<Request> = { ...schema, set: { key: is.string, value: is.optional(is.number) } };
        expect([optional, literal, missingType, missingField]).toHaveLength(4);
    });
});
