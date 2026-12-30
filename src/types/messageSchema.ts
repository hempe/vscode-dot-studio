/**
 * What a webview may send, checked where it arrives (architecture finding 15). A page is code we do not control at run
 * time (an older bundle after an update, a page of another view, a bug): its message is checked against the contract's
 * schema before a provider's switch sees it; an unknown type or a field of the wrong kind is logged and ignored instead
 * of failing somewhere inside the handler.
 *
 * Each contract file next to its union: `export const xRequests: MessageSchema<XRequest> = { ready: {}, set: { key: is.string } }`.
 * The schema has an entry for every type of the union and a check for every field of it (compile errors otherwise), so a
 * new message cannot be forgotten. A check may be looser than the field's type (`is.string` for a union of strings,
 * `is.unknown` for a deep structure), never stricter: `is.string` for an optional field does not compile, it would refuse
 * a message the page may send.
 *
 * Pure code without imports: the extension host uses it; webviews import only the types of these files.
 */

/** A check of a value that accepts every value of type `T` (it may accept more) */
export interface Check<T> {
    (value: unknown): boolean;
    /** Type only: makes a check that refuses some `T` (stricter than the field) a compile error */
    readonly accepts?: (value: T) => void;
}

/** A check for every field of `T` (an optional field's check takes `undefined`) */
export type Fields<T> = { readonly [K in keyof T]-?: Check<T[K]> };

type Message = { readonly type: string };

/** The fields of each type of the union `M` besides `type` */
export type MessageSchema<M extends Message> = {
    readonly [K in M['type']]: Fields<Omit<Extract<M, { readonly type: K }>, 'type'>>;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);

function fieldsAccept(fields: Record<string, Check<unknown>>, value: Record<string, unknown>): string | undefined {
    return Object.keys(fields).find(key => !fields[key](value[key]));
}

export const is = {
    string: ((value: unknown) => typeof value === 'string') as Check<string>,
    number: ((value: unknown) => typeof value === 'number' && !Number.isNaN(value)) as Check<number>,
    boolean: ((value: unknown) => typeof value === 'boolean') as Check<boolean>,
    /** Anything (a deep structure the handler reads with care) */
    unknown: (() => true) as Check<unknown>,
    /** An object, its fields not checked (a deep structure such as a form's values, read by the handler) */
    anyObject: isRecord as Check<object>,

    /** One of the given strings */
    literal<const T extends string>(...values: T[]): Check<T> {
        return (value: unknown) => typeof value === 'string' && (values as string[]).includes(value);
    },

    /** Missing (JSON has no `undefined`; `null` too) or what `check` accepts */
    optional<T>(check: Check<T>): Check<T | undefined | null> {
        return (value: unknown) => value === undefined || value === null || check(value);
    },

    /** An array whose items `check` accepts */
    array<T>(check: Check<T>): Check<readonly T[]> {
        return (value: unknown) => Array.isArray(value) && value.every(item => check(item));
    },

    /** An object whose values `check` accepts */
    record<T>(check: Check<T>): Check<Readonly<Record<string, T>>> {
        return (value: unknown) => isRecord(value) && Object.values(value).every(item => check(item));
    },

    /** An object with these fields (others are allowed); `is.object<Shape>({...})` checks that every field of `Shape` has one */
    object<T>(fields: Fields<T>): Check<T> {
        return (value: unknown) => isRecord(value) && fieldsAccept(fields as Record<string, Check<unknown>>, value) === undefined;
    },

    /** What one of the checks accepts */
    either<A, B>(a: Check<A>, b: Check<B>): Check<A | B> {
        return (value: unknown) => a(value) || b(value);
    },

    /** A union of objects told apart by `key` (`action`, `kind`, ...): the fields of each variant */
    variants<T extends Record<K, string>, K extends string>(key: K, variants: { readonly [V in T[K]]: Fields<Omit<Extract<T, Record<K, V>>, K>> }): Check<T> {
        return (value: unknown) => {
            if (!isRecord(value) || typeof value[key] !== 'string' || !own(variants, value[key] as string)) {
                return false;
            }
            const fields = (variants as Record<string, Record<string, Check<unknown>>>)[value[key] as string];
            return fieldsAccept(fields, value) === undefined;
        };
    },
};

/** A message that passed its schema, or why it did not */
export type Parsed<M> = { readonly message: M; readonly problem?: undefined } | { readonly message?: undefined; readonly problem: string };

/** Checks what a webview posted against the schema of its contract */
export function parseMessage<M extends Message>(value: unknown, schema: MessageSchema<M>): Parsed<M> {
    if (!isRecord(value) || typeof value.type !== 'string') {
        return { problem: 'Unknown message (no type)' };
    }
    if (!own(schema, value.type)) {
        return { problem: `Unknown message type: ${value.type}` };
    }
    const fields = (schema as Record<string, Record<string, Check<unknown>>>)[value.type];
    const field = fieldsAccept(fields, value);
    if (field !== undefined) {
        return { problem: `Message ${value.type} ignored: its field ${field} is not what the contract says` };
    }
    return { message: value as M };
}

/**
 * A webview's message listener that hands `handle` only messages its contract allows; the others are reported through
 * `ignored` (a provider logs them) and dropped. `webview.onDidReceiveMessage(receive(schema, ...))`.
 */
export function receive<M extends Message, R>(schema: MessageSchema<M>, ignored: (problem: string) => void, handle: (message: M) => R): (value: unknown) => R | undefined {
    return (value: unknown) => {
        const parsed = parseMessage(value, schema);
        if (parsed.problem !== undefined) {
            ignored(parsed.problem);
            return undefined;
        }
        return handle(parsed.message);
    };
}
