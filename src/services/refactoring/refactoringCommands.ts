/**
 * The commands of the refactorings (their code actions run them). The startup code registers them before the refactoring chunk
 * (src/features/loaders.ts) has loaded: a command of an active extension that is not registered is "not found". Pure: no imports, so the
 * startup code does not pull the refactorings into extension.js. A test checks the list against the refactorings themselves.
 */
export const REFACTORING_COMMANDS: readonly string[] = [
    'shinobi.refactor.extractMethodChecked',
    'shinobi.refactor.extractLocalFunctionChecked',
    'shinobi.refactor.extractInterface',
    'shinobi.refactor.extractPartial',
    'shinobi.refactor.extractSuperclass',
    'shinobi.refactor.pullUp',
    'shinobi.refactor.useBaseType',
    'shinobi.refactor.pushDown',
    'shinobi.refactor.convertType',
    'shinobi.refactor.extractClass',
    'shinobi.refactor.moveTypeNamespace',
    'shinobi.refactor.changeSignature',
];
