import * as vscode from 'vscode';
import { t } from '../../../core/i18n';
import { CLR_EXCEPTIONS } from './exceptionCatalog';
import { ExceptionColumn, withChoice } from '../../../types/exceptionFilters';
import { ExceptionBreakpoints } from './exceptionBreakpointsTracker';
import { ExceptionSettingsStore } from './exceptionSettingsStore';

/**
 * Break When Thrown / Don't Break on This Type, from an exception stop (Visual Studio's exception helper has them as the
 * "Break when this exception type is thrown" checkbox). Loaded with the Exception Settings window (src/features/loaders.ts).
 */

/** The type the debugger stopped on, or a message when it is not stopped on an exception */
function stoppedType(): { type: string; breakMode?: string } | undefined {
    const stopped = ExceptionBreakpoints.stoppedException;
    if (!stopped) {
        void vscode.window.showInformationMessage(t('The debugger is not stopped on an exception.'));
        return undefined;
    }
    return stopped;
}

async function setChoice(type: string, column: ExceptionColumn, value: boolean): Promise<void> {
    const settings = ExceptionSettingsStore.settings;
    const editor = ExceptionSettingsStore.seen.filters;
    let next = withChoice(settings, editor, column, type, value);
    // A type the list does not have is added, so the window shows the choice
    if (!next.custom.includes(type) && !CLR_EXCEPTIONS.includes(type)) {
        next = { ...next, custom: [...next.custom, type] };
    }
    await ExceptionSettingsStore.update(next);
}

/** Break When This Exception Type Is Thrown */
export async function breakWhenThrown(): Promise<void> {
    const stopped = stoppedType();
    if (!stopped) {
        return;
    }
    await setChoice(stopped.type, 'thrown', true);
    void vscode.window.setStatusBarMessage(t('The debugger breaks when {0} is thrown.', stopped.type), 4000);
}

/** Don't Break on This Exception Type: the column it stopped for (thrown, or user-unhandled) */
export async function dontBreakOnType(): Promise<void> {
    const stopped = stoppedType();
    if (!stopped) {
        return;
    }
    if (stopped.breakMode === 'unhandled') {
        void vscode.window.showInformationMessage(t('The debugger always stops on an unhandled exception: {0} ends the program.', stopped.type));
        return;
    }
    const column: ExceptionColumn = stopped.breakMode === 'userUnhandled' ? 'userUnhandled' : 'thrown';
    await setChoice(stopped.type, column, false);
    void vscode.window.setStatusBarMessage(t('The debugger no longer breaks on {0}.', stopped.type), 4000);
}
