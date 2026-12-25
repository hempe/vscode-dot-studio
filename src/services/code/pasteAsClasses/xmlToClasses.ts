import { bare, capitalize, identifier, NameRegistry } from './csharpNames';

/**
 * Visual Studio's Edit > Paste Special > Paste XML As Classes, as a pure function: XML text in, C# classes out (four spaces, no
 * namespace). Visual Studio infers a schema from the sample and writes xsd.exe's classes for it (see docs/paste-as-classes.md for the
 * samples this is tested against): `public partial class` per element with attributes or child elements, named after the root element
 * and, below it, the path of element names (`root` → `rootColor`); private fields with `XmlSerializer` attributes; a child element that
 * repeats is an array with `XmlElementAttribute`, a wrapper element around one repeated element an array with `XmlArrayItemAttribute`;
 * values get the narrowest type all samples fit (`01` → `byte`, `-1` → `sbyte`, `1.5` → `decimal`, `true` → `bool`, dates →
 * `System.DateTime`); an optional value of a value type gets its `...Specified` property.
 */

/** What the XML reader found wrong: where (the character, from 0); the user sees the position, the reader's comments say what */
class XmlSyntaxError {
    constructor(readonly offset: number) {}
}

/** The classes, or where the text stops being XML */
export type XmlToClassesResult = { readonly code: string } | { readonly problem: 'invalid'; readonly offset: number };

/** An element of the sample: name without prefix, attributes in order, child elements, and its own text */
interface XmlElement {
    readonly name: string;
    readonly attributes: readonly (readonly [string, string])[];
    readonly children: XmlElement[];
    text: string;
}

const ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decode(text: string): string {
    return text.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (whole, entity: string) => {
        if (entity.startsWith('#x')) {
            return String.fromCodePoint(parseInt(entity.slice(2), 16));
        }
        if (entity.startsWith('#')) {
            return String.fromCodePoint(parseInt(entity.slice(1), 10));
        }
        return ENTITIES[entity] ?? whole;
    });
}

/** The local name: `a:item` → `item` */
const localName = (name: string): string => name.slice(name.indexOf(':') + 1);

/** A small XML reader: elements, attributes, text, CDATA; comments, processing instructions and the DOCTYPE are skipped */
function parseXml(xml: string): { root: XmlElement; namespace: string } {
    const text = xml.trim();
    const stack: XmlElement[] = [];
    let root: XmlElement | undefined;
    let namespace = '';
    let at = 0;
    const fail = (): never => {
        throw new XmlSyntaxError(at);
    };
    while (at < text.length) {
        const open = text.indexOf('<', at);
        if (open < 0 || open > at) {
            const chunk = text.slice(at, open < 0 ? text.length : open);
            if (stack.length) {
                stack[stack.length - 1].text += decode(chunk);
            } else if (chunk.trim()) {
                fail(); // text outside the root element
            }
            if (open < 0) {
                break;
            }
            at = open;
        }
        if (text.startsWith('<!--', at)) {
            const end = text.indexOf('-->', at);
            at = end < 0 ? fail() : end + 3; // a comment not closed
        } else if (text.startsWith('<![CDATA[', at)) {
            const end = text.indexOf(']]>', at);
            if (end < 0 || !stack.length) {
                fail(); // CDATA outside an element, or not closed
            }
            stack[stack.length - 1].text += text.slice(at + 9, end);
            at = end + 3;
        } else if (text.startsWith('<?', at)) {
            const end = text.indexOf('?>', at);
            at = end < 0 ? fail() : end + 2; // a processing instruction not closed
        } else if (text.startsWith('<!', at)) {
            // A DOCTYPE, with an internal subset in brackets
            const bracket = text.indexOf('[', at);
            const close = text.indexOf('>', at);
            const end = bracket >= 0 && bracket < close ? text.indexOf(']>', bracket) + 1 : close;
            at = end <= 0 ? fail() : end + 1; // a declaration not closed
        } else if (text.startsWith('</', at)) {
            const match = /^<\/([^\s>]+)\s*>/.exec(text.slice(at));
            const element = stack.pop();
            if (!match || !element || localName(match[1]) !== element.name) {
                fail(); // a closing tag that does not close the open element
            }
            at += match![0].length;
        } else {
            const match = /^<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/.exec(text.slice(at));
            if (!match) {
                fail(); // a malformed tag
            }
            const attributes: [string, string][] = [];
            for (const attribute of match![2].matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
                const [, name, double, single] = attribute;
                if (name === 'xmlns' && !root) {
                    namespace = decode(double ?? single ?? '');
                }
                // Namespace declarations and xsi:/xml: attributes are not data
                if (name !== 'xmlns' && !/^(xmlns|xsi|xml):/.test(name)) {
                    attributes.push([localName(name), decode(double ?? single ?? '')]);
                }
            }
            const element: XmlElement = { name: localName(match![1]), attributes, children: [], text: '' };
            if (stack.length) {
                stack[stack.length - 1].children.push(element);
            } else if (root) {
                fail(); // a second root element
            } else {
                root = element;
            }
            if (!match![3]) {
                stack.push(element);
            }
            at += match![0].length;
        }
    }
    if (stack.length) {
        fail(); // an element not closed
    }
    return { root: root ?? fail(), namespace };
}

/** What all the elements at one place of the document (the same path of names) had */
interface ElementInfo {
    readonly name: string;
    instances: number;
    /** Each instance's text, trimmed */
    readonly texts: string[];
    readonly attributes: Map<string, { readonly values: string[] }>;
    readonly children: Map<string, ChildInfo>;
}

interface ChildInfo {
    readonly info: ElementInfo;
    /** The most times it came in one parent */
    maxOccurs: number;
    /** In how many of the parents it came */
    presentIn: number;
}

const newInfo = (name: string): ElementInfo => ({ name, instances: 0, texts: [], attributes: new Map(), children: new Map() });

function collect(element: XmlElement, info: ElementInfo): void {
    info.instances++;
    info.texts.push(element.text.trim());
    for (const [name, value] of element.attributes) {
        const attribute = info.attributes.get(name) ?? { values: [] };
        attribute.values.push(value);
        info.attributes.set(name, attribute);
    }
    const counts = new Map<string, number>();
    for (const child of element.children) {
        counts.set(child.name, (counts.get(child.name) ?? 0) + 1);
        let entry = info.children.get(child.name);
        if (!entry) {
            entry = { info: newInfo(child.name), maxOccurs: 0, presentIn: 0 };
            info.children.set(child.name, entry);
        }
        collect(child, entry.info);
    }
    for (const [name, count] of counts) {
        const entry = info.children.get(name)!;
        entry.maxOccurs = Math.max(entry.maxOccurs, count);
        entry.presentIn++;
    }
}

const isSimple = (info: ElementInfo): boolean => info.attributes.size === 0 && info.children.size === 0;
const hasText = (info: ElementInfo): boolean => info.texts.some(text => text !== '');

/** A simple type: the C# type, the `DataType` an attribute needs, and whether it is a value type (an optional one gets `...Specified`) */
interface SimpleType {
    readonly type: string;
    readonly dataType?: 'date' | 'time';
    readonly valueType: boolean;
}

const INTEGER_TYPES: readonly (readonly [string, bigint, bigint])[] = [
    ['byte', 0n, 255n], ['sbyte', -128n, 127n], ['ushort', 0n, 65535n], ['short', -32768n, 32767n],
    ['uint', 0n, 4294967295n], ['int', -2147483648n, 2147483647n], ['ulong', 0n, 18446744073709551615n],
    ['long', -9223372036854775808n, 9223372036854775807n],
];

/** The narrowest XML Schema type all values fit, as xsd's inference picks it, in C# */
function simpleType(values: readonly string[]): SimpleType {
    if (values.length === 0 || values.every(value => value === '')) {
        return { type: 'object', valueType: false };
    }
    const all = (pattern: RegExp) => values.every(value => pattern.test(value));
    if (all(/^(true|false)$/)) {
        return { type: 'bool', valueType: true };
    }
    if (all(/^[+-]?\d+$/)) {
        const numbers = values.map(value => BigInt(value));
        const fit = INTEGER_TYPES.find(([, min, max]) => numbers.every(n => n >= min && n <= max));
        return { type: fit?.[0] ?? 'decimal', valueType: true };
    }
    if (all(/^[+-]?(\d+\.\d*|\.\d+|\d+)$/)) {
        return { type: 'decimal', valueType: true };
    }
    if (all(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/)) {
        return { type: 'System.DateTime', valueType: true };
    }
    if (all(/^\d{4}-\d{2}-\d{2}(Z|[+-]\d{2}:\d{2})?$/)) {
        return { type: 'System.DateTime', dataType: 'date', valueType: true };
    }
    if (all(/^\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/)) {
        return { type: 'System.DateTime', dataType: 'time', valueType: true };
    }
    return { type: 'string', valueType: false };
}

/** A member of a class: its field and property, the property's attribute, and whether it has a `...Specified` companion */
interface Member {
    readonly name: string;
    readonly type: string;
    readonly attribute?: string;
    readonly specified: boolean;
}

interface ClassDef {
    readonly name: string;
    readonly root: boolean;
    readonly rootName?: string;
    readonly members: readonly Member[];
}

const XML = 'System.Xml.Serialization';

/** `("name", DataType = "date", IsNullable = false)`, leaving out what is not needed; empty arguments give `()` */
const args = (...parts: (string | undefined | false)[]) => `(${parts.filter(Boolean).join(', ')})`;

/** XML text → the classes Visual Studio's Paste XML As Classes writes for it (see the comment at the top) */
export function xmlToClasses(xml: string): XmlToClassesResult {
    let parsed: ReturnType<typeof parseXml>;
    try {
        parsed = parseXml(xml);
    } catch (error) {
        if (error instanceof XmlSyntaxError) {
            return { problem: 'invalid', offset: error.offset + xml.length - xml.trimStart().length };
        }
        throw error;
    }
    const { root, namespace } = parsed;
    const rootInfo = newInfo(root.name);
    collect(root, rootInfo);
    const names = new NameRegistry();
    const classes: ClassDef[] = [];

    const classFor = (info: ElementInfo, className: string, isRoot: boolean): string => {
        const index = classes.length;
        classes.push({ name: className, root: isRoot, members: [] });
        const memberNames = new NameRegistry();
        const members: Member[] = [];
        for (const [xmlName, child] of info.children) {
            const name = memberNames.take(identifier(xmlName, 'Item'));
            const renamed = bare(name) !== xmlName ? `"${xmlName}"` : undefined;
            const optional = child.presentIn < info.instances;
            const wrapped = wrapperItem(child.info);
            if (wrapped) {
                // <items><item/><item/></items>: an array of the items, the wrapper's name on the property
                const [itemName, item] = wrapped;
                const itemType = isSimple(item.info) ? simpleType(item.info.texts) : undefined;
                const type = itemType?.type ?? classFor(item.info, names.take(`${className}${capitalize(name)}${capitalize(identifier(itemName, 'Item'))}`), false);
                members.push({
                    name, type: `${type}[]`, specified: false,
                    attribute: `${XML}.XmlArrayItemAttribute${args(`"${itemName}"`, itemType?.dataType && `DataType = "${itemType.dataType}"`, 'IsNullable = false')}`,
                });
                continue;
            }
            const many = child.maxOccurs > 1;
            if (isSimple(child.info)) {
                const simple = simpleType(child.info.texts);
                const attribute = many || renamed || simple.dataType
                    ? `${XML}.XmlElementAttribute${args(many ? `"${xmlName}"` : renamed, simple.dataType && `DataType = "${simple.dataType}"`)}`
                    : undefined;
                members.push({ name, type: many ? `${simple.type}[]` : simple.type, attribute, specified: !many && optional && simple.valueType });
            } else {
                const type = classFor(child.info, names.take(`${className}${capitalize(name)}`), false);
                const attribute = many || renamed ? `${XML}.XmlElementAttribute${args(`"${xmlName}"`)}` : undefined;
                members.push({ name, type: many ? `${type}[]` : type, attribute, specified: false });
            }
        }
        for (const [xmlName, attribute] of info.attributes) {
            const name = memberNames.take(identifier(xmlName, 'Attribute'));
            const simple = simpleType(attribute.values);
            const renamed = bare(name) !== xmlName ? `"${xmlName}"` : undefined;
            members.push({
                name, type: simple.type === 'object' ? 'string' : simple.type,
                attribute: `${XML}.XmlAttributeAttribute${args(renamed, simple.dataType && `DataType = "${simple.dataType}"`)}`,
                specified: simple.valueType && attribute.values.length < info.instances,
            });
        }
        if (hasText(info) && info.children.size > 0) {
            // Mixed content: the text between the elements
            members.push({ name: memberNames.take('Text'), type: 'string[]', attribute: `${XML}.XmlTextAttribute${args()}`, specified: false });
        } else if (hasText(info) || (isRoot && isSimple(info))) {
            const simple = simpleType(info.texts);
            members.push({
                name: memberNames.take('Value'), type: simple.type === 'object' ? 'string' : simple.type,
                attribute: `${XML}.XmlTextAttribute${args(simple.dataType && `DataType = "${simple.dataType}"`)}`, specified: false,
            });
        }
        classes[index] = { name: className, root: isRoot, rootName: isRoot && bare(className) !== info.name ? info.name : undefined, members };
        return className;
    };

    classFor(rootInfo, names.take(identifier(root.name, 'Rootobject')), true);
    const ns = `Namespace = "${namespace}"`;
    const body = classes.map(def => {
        const lines = [
            '/// <remarks/>',
            '[System.SerializableAttribute()]',
            '[System.ComponentModel.DesignerCategoryAttribute("code")]',
            `[${XML}.XmlTypeAttribute${args('AnonymousType = true', namespace && ns)}]`,
            ...def.root ? [`[${XML}.XmlRootAttribute${args(def.rootName && `"${def.rootName}"`, ns, 'IsNullable = false')}]`] : [],
            `public partial class ${def.name}`,
            '{',
        ];
        const fields = def.members.flatMap(member => [
            `private ${member.type} ${bare(member.name)}Field;`,
            ...member.specified ? [`private bool ${bare(member.name)}FieldSpecified;`] : [],
        ]);
        for (const field of fields) {
            lines.push('', `    ${field}`);
        }
        const property = (type: string, name: string, field: string, attribute: string | undefined) => [
            '    /// <remarks/>',
            ...attribute ? [`    [${attribute}]`] : [],
            `    public ${type} ${name}`,
            '    {',
            '        get',
            '        {',
            `            return this.${field};`,
            '        }',
            '        set',
            '        {',
            `            this.${field} = value;`,
            '        }',
            '    }',
        ];
        for (const member of def.members) {
            lines.push('', ...property(member.type, member.name, `${bare(member.name)}Field`, member.attribute));
            if (member.specified) {
                lines.push('', ...property('bool', `${bare(member.name)}Specified`, `${bare(member.name)}FieldSpecified`, `${XML}.XmlIgnoreAttribute()`));
            }
        }
        lines.push('}');
        return lines.join('\n');
    });
    return { code: `// NOTE: Generated code may require at least .NET Framework 4.5 or .NET Core/Standard 2.0.\n${body.join('\n\n')}` };
}

/** A wrapper element: no attributes and no text, one kind of child element that repeats; the child, else undefined */
function wrapperItem(info: ElementInfo): [string, ChildInfo] | undefined {
    if (info.attributes.size > 0 || hasText(info) || info.children.size !== 1) {
        return undefined;
    }
    const [entry] = info.children;
    return entry[1].maxOccurs > 1 ? entry : undefined;
}
