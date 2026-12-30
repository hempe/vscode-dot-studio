/** C# names for Paste JSON / XML As Classes: identifiers from JSON property names and XML element names */

/** C#'s reserved keywords: a property with one of these names gets `@` in front (`@class`), its name stays the same for serializers */
const KEYWORDS = new Set([
    'abstract', 'as', 'base', 'bool', 'break', 'byte', 'case', 'catch', 'char', 'checked', 'class', 'const', 'continue', 'decimal', 'default',
    'delegate', 'do', 'double', 'else', 'enum', 'event', 'explicit', 'extern', 'false', 'finally', 'fixed', 'float', 'for', 'foreach', 'goto',
    'if', 'implicit', 'in', 'int', 'interface', 'internal', 'is', 'lock', 'long', 'namespace', 'new', 'null', 'object', 'operator', 'out',
    'override', 'params', 'private', 'protected', 'public', 'readonly', 'ref', 'return', 'sbyte', 'sealed', 'short', 'sizeof', 'stackalloc',
    'static', 'string', 'struct', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'uint', 'ulong', 'unchecked', 'unsafe', 'ushort',
    'using', 'virtual', 'void', 'volatile', 'while',
]);

/**
 * A C# identifier for a name from the data: the characters an identifier can't hold are left out (`first-name` → `firstname`, as Visual
 * Studio does), a leading digit gets `_`, a keyword gets `@`; `fallback` when nothing is left.
 */
export function identifier(name: string, fallback: string): string {
    let id = [...name].filter(char => /[\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}]/u.test(char)).join('');
    if (!id) {
        return fallback;
    }
    if (/^[\p{Nd}\p{Mn}\p{Mc}\p{Pc}]/u.test(id) && !id.startsWith('_')) {
        id = `_${id}`;
    }
    return KEYWORDS.has(id) ? `@${id}` : id;
}

/** The name without the `@` of a keyword: what two names are compared by */
export const bare = (id: string): string => id.startsWith('@') ? id.slice(1) : id;

/** The first letter upper case (`address` → `Address`), as Visual Studio names the class of a JSON object */
export function capitalize(id: string): string {
    const name = bare(id);
    return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Words whose singular is not the plural without its ending (Visual Studio's pluralization service knows these too: `data` → `Datum`) */
const IRREGULAR: Readonly<Record<string, string>> = {
    people: 'person', children: 'child', men: 'man', women: 'woman', data: 'datum', criteria: 'criterion', media: 'medium',
    indices: 'index', matrices: 'matrix', vertices: 'vertex', feet: 'foot', teeth: 'tooth', geese: 'goose', mice: 'mouse',
    analyses: 'analysis', bases: 'base', statuses: 'status', aliases: 'alias', buses: 'bus', quizzes: 'quiz', movies: 'movie',
    cookies: 'cookie', series: 'series', species: 'species', news: 'news',
};

/** Ends in -s but is not a plural (`status`, `address`, `analysis`) */
const NOT_PLURAL = /(ss|us|is|os)$/i;

/** The singular of an English plural, for the item class of an array (`Colors` → `Color`, `categories` → `category`); the case kept */
export function singular(word: string): string {
    const lower = word.toLowerCase();
    for (const [plural, single] of Object.entries(IRREGULAR)) {
        // The whole name, or its last word (`userData` → `userDatum`)
        const at = word.length - plural.length;
        if (lower.endsWith(plural) && (at === 0 || /[A-Z_]/.test(word.charAt(at)))) {
            const tail = word.charAt(at);
            return word.slice(0, at) + (tail === tail.toUpperCase() ? single.charAt(0).toUpperCase() : single.charAt(0)) + single.slice(1);
        }
    }
    if (NOT_PLURAL.test(lower) || !lower.endsWith('s') || lower.length < 3) {
        return word;
    }
    if (/[^aeiou]ies$/.test(lower)) {
        return `${word.slice(0, -3)}y`;
    }
    if (/(ss|us|x|z|ch|sh)es$/.test(lower)) {
        return word.slice(0, -2);
    }
    return word.slice(0, -1);
}

/** Hands out class names: the same name twice gets a number (`Address`, `Address1`) */
export class NameRegistry {
    private readonly used = new Set<string>();

    constructor(reserved: Iterable<string> = []) {
        for (const name of reserved) {
            this.used.add(name.toLowerCase());
        }
    }

    take(name: string): string {
        let candidate = name;
        for (let n = 1; this.used.has(candidate.toLowerCase()); n++) {
            candidate = `${name}${n}`;
        }
        this.used.add(candidate.toLowerCase());
        return candidate;
    }
}
