/**
 * The colours of the Solution Explorer's built-in icons (codicons): Visual Studio's colours in dark themes, darker ones in light themes,
 * each with at least 3:1 contrast to the side bar (WCAG's minimum for icons) of VS Code's dark, light and high contrast themes (#56).
 * The tree uses them as CSS variables (`iconColor`); `iconColorCss` defines them per theme kind (the body's `vscode-light` class).
 */
export const ICON_COLORS = {
    /** Dependencies and its categories, Properties, Connected Services, analyzers, gRPC references, most files */
    neutral: { dark: '#dcdcdc', light: '#424242' },
    folder: { dark: '#d8ac6a', light: '#9a6a00' },
    solution: { dark: '#d294e2', light: '#8e44ad' },
    csharp: { dark: '#3ba745', light: '#2b8a3e' },
    /** Visual Basic and solution files: Visual Studio's purple is too dark on a dark side bar */
    vb: { dark: '#b180d7', light: '#68217a' },
    fsharp: { dark: '#378bba', light: '#1e6fa8' },
    typescript: { dark: '#3178c6', light: '#3178c6' },
    javascript: { dark: '#f1e05a', light: '#7a6000' },
    sql: { dark: '#d7ba7d', light: '#9a6a00' },
    msbuild: { dark: '#c5c5c5', light: '#6a6a6a' },
} as const;

export type IconColor = keyof typeof ICON_COLORS;

const variable = (name: IconColor) => `--shinobi-icon-${name}`;

/** The CSS colour of a built-in icon */
export const iconColor = (name: IconColor) => `var(${variable(name)})`;

/** The variables for dark and high contrast themes, and for light ones */
export function iconColorCss(): string {
    const block = (kind: 'dark' | 'light') => (Object.keys(ICON_COLORS) as IconColor[]).map(name => `${variable(name)}: ${ICON_COLORS[name][kind]};`).join(' ');
    return `body { ${block('dark')} }\nbody.vscode-light, body.vscode-high-contrast-light { ${block('light')} }`;
}
