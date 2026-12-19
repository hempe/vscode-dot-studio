import * as vscode from 'vscode';
import { scanInlineValues, valuesByName } from './inlineValueScanner';

const SETTING = 'inlineValues';

interface DapScope { variablesReference: number; expensive?: boolean }
interface DapVariable { name: string; value: string }

/**
 * The debug session of the stopped frame VS Code asks about: the focused frame's. Frame IDs are per session, so no guess from
 * the active session (blazorwasm and compound launches run several): another session would answer for a different frame.
 */
function sessionOf(frameId: number): vscode.DebugSession | undefined {
    const item = vscode.debug.activeStackItem;
    return item instanceof vscode.DebugStackFrame && item.frameId === frameId ? item.session : undefined;
}

/** The values of the frame's variables by name, from the debugger (its cheap scopes: Locals) */
async function frameValues(session: vscode.DebugSession, frameId: number): Promise<Map<string, string>> {
    const { scopes } = await session.customRequest('scopes', { frameId }) as { scopes: DapScope[] };
    const lists = await Promise.all(scopes
        .filter(scope => !scope.expensive && scope.variablesReference > 0)
        .map(async scope => ((await session.customRequest('variables', { variablesReference: scope.variablesReference })) as { variables: DapVariable[] }).variables));
    return valuesByName(lists);
}

/**
 * Variable values in the editor while debugging C#: VS Code asks every inline values provider of the language. Neither C# extension
 * gives any, and VS Code's own guess (`debug.inlineValues: "on"`, by name) works only with netcoredbg: Microsoft's debugger names its
 * variables with their type (`count [int]`). So this one names the stopped method's locals and parameters (a lexical scan) and takes their
 * values from the frame's variables itself. Registered only while `shinobi.debug.inlineValues` is on: a registered provider makes VS Code
 * skip its own guess, so off gives back the extensions' behaviour. `debug.inlineValues: "off"` still turns all inline values off (VS Code
 * does not ask providers then).
 */
export class CSharpInlineValuesProvider implements vscode.InlineValuesProvider {
    async provideInlineValues(document: vscode.TextDocument, viewPort: vscode.Range, context: vscode.InlineValueContext): Promise<vscode.InlineValue[]> {
        const spots = scanInlineValues(document.getText(), context.stoppedLocation.start, { startLine: viewPort.start.line, endLine: viewPort.end.line });
        const session = sessionOf(context.frameId);
        if (!spots.length || !session) {
            return [];
        }
        const values = await frameValues(session, context.frameId).catch(() => new Map<string, string>());
        return spots
            .filter(spot => values.has(spot.name))
            .map(spot => new vscode.InlineValueText(new vscode.Range(spot.line, spot.start, spot.line, spot.end), `${spot.name} = ${values.get(spot.name)}`));
    }
}

export function registerInlineValues(context: vscode.ExtensionContext): void {
    let registration: vscode.Disposable | undefined;
    const apply = () => {
        const enabled = vscode.workspace.getConfiguration('shinobi.debug').get<boolean>(SETTING, true);
        if (enabled && !registration) {
            registration = vscode.languages.registerInlineValuesProvider({ language: 'csharp' }, new CSharpInlineValuesProvider());
        } else if (!enabled && registration) {
            registration.dispose();
            registration = undefined;
        }
    };
    apply();
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration(`shinobi.debug.${SETTING}`)) {
                apply();
            }
        }),
        { dispose: () => registration?.dispose() },
    );
}
