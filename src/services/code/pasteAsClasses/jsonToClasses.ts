import { Node, ParseError, parseTree } from 'jsonc-parser';
import { capitalize, identifier, NameRegistry, singular } from './csharpNames';

/**
 * Visual Studio's Edit > Paste Special > Paste JSON As Classes, as a pure function: JSON text in, C# classes out (indented with four
 * spaces, no namespace: they go where the cursor is). The output follows Visual Studio 2022's (see docs/paste-as-classes.md for the
 * samples it is tested against): a class `Rootobject` for the root, `public <type> <json name> { get; set; }` properties with the JSON
 * names as they are, a class per nested object named after its property (`address` → `Address`) and for array items its singular
 * (`Colors` → `Color`), arrays as `T[]`, whole numbers as `int` (`long` when too big), other numbers as `float`, ISO dates as
 * `DateTime`, `null` as `object`. Arrays of objects merge their items: a property any item has is in the class. A value that is
 * `null` somewhere makes a value type nullable (`int?`), and, with `nullable` (the file's nullable context is on), a reference type too.
 */
export interface JsonToClassesOptions {
    /** The C# nullable context is on where the classes go: types of values that were `null` get `?` */
    readonly nullable?: boolean;
}

/** The classes; or the text is no JSON (`offset`: the character of the first error, from 0), or JSON but no object or array */
export type JsonToClassesResult = { readonly code: string } | { readonly problem: 'invalid'; readonly offset: number } | { readonly problem: 'notObject' };

/** What the samples of one value said: merged over all the values seen at that place */
type Shape =
    | { readonly kind: 'null' }
    | { readonly kind: 'bool' | 'int' | 'long' | 'float' | 'string' | 'date' | 'any'; readonly nullable: boolean }
    | { readonly kind: 'object'; readonly props: Map<string, Shape>; readonly nullable: boolean }
    | { readonly kind: 'array'; readonly item: Shape | undefined; readonly nullable: boolean };

/** ISO 8601 dates and times, which Visual Studio reads as `DateTime` (Json.NET's date parsing) */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/** A JSON number's text: `int` when it is whole and fits, else `long`, else `float` (as Visual Studio types them) */
function numberKind(text: string): 'int' | 'long' | 'float' {
    if (!/^-?\d+$/.test(text)) {
        return 'float';
    }
    const value = BigInt(text);
    if (value >= -2147483648n && value <= 2147483647n) {
        return 'int';
    }
    return value >= -9223372036854775808n && value <= 9223372036854775807n ? 'long' : 'float';
}

const isNullable = (shape: Shape): boolean => shape.kind === 'null' || shape.nullable;

function withNullable(shape: Shape, nullable: boolean): Shape {
    if (shape.kind === 'null' || !nullable || shape.nullable) {
        return shape;
    }
    return { ...shape, nullable: true };
}

/** Two samples of the same place as one: numbers widen, a date and a string are a string, objects merge their properties, the rest is `object` */
function merge(a: Shape | undefined, b: Shape): Shape {
    if (!a) {
        return b;
    }
    if (a.kind === 'null') {
        return withNullable(b, true);
    }
    if (b.kind === 'null') {
        return withNullable(a, true);
    }
    const nullable = a.nullable || b.nullable;
    if (a.kind === 'object' && b.kind === 'object') {
        const props = new Map(a.props);
        for (const [name, shape] of b.props) {
            props.set(name, merge(props.get(name), shape));
        }
        return { kind: 'object', props, nullable };
    }
    if (a.kind === 'array' && b.kind === 'array') {
        return { kind: 'array', item: b.item ? merge(a.item, b.item) : a.item, nullable };
    }
    if (a.kind === b.kind) {
        return withNullable(a, nullable);
    }
    const kinds = new Set([a.kind, b.kind]);
    const numbers = ['int', 'long', 'float'];
    if ([...kinds].every(kind => numbers.includes(kind))) {
        return { kind: kinds.has('float') ? 'float' : 'long', nullable };
    }
    if (kinds.has('date') && kinds.has('string')) {
        return { kind: 'string', nullable };
    }
    return { kind: 'any', nullable };
}

/** The shape of a value of the parsed tree (the tree keeps the written text of numbers and the order of the keys, which JSON.parse does not) */
function shapeOf(node: Node, json: string): Shape {
    switch (node.type) {
        case 'null':
            return { kind: 'null' };
        case 'boolean':
            return { kind: 'bool', nullable: false };
        case 'number':
            return { kind: numberKind(json.slice(node.offset, node.offset + node.length)), nullable: false };
        case 'string':
            return { kind: ISO_DATE.test(String(node.value)) ? 'date' : 'string', nullable: false };
        case 'array': {
            let item: Shape | undefined;
            for (const element of node.children ?? []) {
                item = merge(item, shapeOf(element, json));
            }
            return { kind: 'array', item, nullable: false };
        }
        case 'object': {
            const props = new Map<string, Shape>();
            for (const property of node.children ?? []) {
                const [key, child] = property.children ?? [];
                if (key && child) {
                    const name = String(key.value);
                    props.set(name, merge(props.get(name), shapeOf(child, json)));
                }
            }
            return { kind: 'object', props, nullable: false };
        }
        default:
            return { kind: 'any', nullable: false };
    }
}

interface ClassDef {
    readonly name: string;
    readonly members: readonly { readonly type: string; readonly name: string }[];
}

/** JSON text → Visual Studio's classes for it (see the comment at the top) */
export function jsonToClasses(json: string, options: JsonToClassesOptions = {}): JsonToClassesResult {
    const errors: ParseError[] = [];
    const tree = parseTree(json, errors, { disallowComments: true, allowTrailingComma: false });
    if (!tree || errors.length) {
        return { problem: 'invalid', offset: errors[0]?.offset ?? 0 };
    }
    if (tree.type !== 'object' && tree.type !== 'array') {
        return { problem: 'notObject' };
    }
    const shape = shapeOf(tree, json);
    // A root array: Visual Studio's `Rootobject` with one property `Property1` of the array
    const root: Shape = shape.kind === 'array'
        ? { kind: 'object', props: new Map([['Property1', shape]]), nullable: false }
        : shape;
    const names = new NameRegistry(['Rootobject']);
    const classes: ClassDef[] = [];
    const nullable = !!options.nullable;

    const classFor = (object: Extract<Shape, { kind: 'object' }>, className: string): string => {
        const index = classes.length;
        classes.push({ name: className, members: [] });
        const memberNames = new NameRegistry();
        const members = [...object.props].map(([jsonName, propShape]) => {
            const name = memberNames.take(identifier(jsonName, 'Property'));
            return { name, type: typeOf(propShape, jsonName, false) };
        });
        classes[index] = { name: className, members };
        return className;
    };

    /** The C# type of a value; `item`: the value is an array's item (its class is named after the singular) */
    const typeOf = (valueShape: Shape, jsonName: string, item: boolean): string => {
        const optional = (type: string, valueType: boolean) => isNullable(valueShape) && (valueType || nullable) ? `${type}?` : type;
        switch (valueShape.kind) {
            case 'null':
            case 'any':
                return optional('object', false);
            case 'bool':
                return optional('bool', true);
            case 'int':
            case 'long':
            case 'float':
                return optional(valueShape.kind, true);
            case 'date':
                return optional('DateTime', true);
            case 'string':
                return optional('string', false);
            case 'array':
                return optional(`${valueShape.item ? typeOf(valueShape.item, jsonName, true) : 'object'}[]`, false);
            case 'object': {
                const base = capitalize(identifier(item ? singular(jsonName) : jsonName, 'Class'));
                // An array at the root: its items are `Class1` (Visual Studio's name)
                const className = names.take(jsonName === 'Property1' && shape.kind === 'array' ? 'Class1' : base);
                return optional(classFor(valueShape, className), false);
            }
        }
    };

    if (root.kind !== 'object') {
        return { problem: 'notObject' };
    }
    classFor(root, 'Rootobject');
    return { code: classes.map(def => [
        `public class ${def.name}`,
        '{',
        ...def.members.map(member => `    public ${member.type} ${member.name} { get; set; }`),
        '}',
    ].join('\n')).join('\n\n') };
}
