import type { CommandManifest } from './types';

/**
 * package.json's commands of other.ts, and those that the registry does not register (`registeredIn`): the log, Rename Symbol, and the
 * lazy features' entries that register their commands themselves (`npm run generate:manifest`). Keyed by feature (features.json).
 */
export const otherManifests = {
    core: {
        'shinobi.showLog': { title: 'Show Log', category: '.NET', registeredIn: 'src/activation/logging.ts' },
    },
    options: {
        'shinobi.options.open': { title: 'Options...', category: '.NET' },
    },
    project: {
        'shinobi.projectProperties.open': { title: 'Project Properties', category: '.NET' },
    },
    code: {
        'shinobi.codeCleanup.file': { title: 'Code Cleanup', category: '.NET' },
        'shinobi.editor.pasteJsonAsClasses': { title: 'Paste JSON As Classes', category: '.NET' },
        'shinobi.editor.pasteXmlAsClasses': { title: 'Paste XML As Classes', category: '.NET' },
        'shinobi.renameSymbol': { title: 'Rename Symbol (and Offer to Rename the File)', category: '.NET', registeredIn: 'src/services/code/renameSync.ts' },
    },
    templates: {
        'shinobi.solution.new': { title: 'Create New Project...', category: '.NET' },
    },
    refactoring: {
        'shinobi.refactor.extractInterface': { title: 'Extract Interface...', category: '.NET' },
        'shinobi.refactor.extractPartial': { title: 'Extract Members to Partial Class...', category: '.NET' },
        'shinobi.refactor.extractMethodChecked': { title: 'Extract Method (checked)...', category: '.NET' },
        'shinobi.refactor.extractLocalFunctionChecked': { title: 'Extract Local Function (checked)...', category: '.NET' },
        'shinobi.refactor.pullUp': { title: 'Pull Members Up...', category: '.NET' },
        'shinobi.refactor.useBaseType': { title: 'Use Base Type Where Possible...', category: '.NET' },
        'shinobi.refactor.pushDown': { title: 'Push Members Down...', category: '.NET' },
        'shinobi.refactor.convertType': { title: 'Convert Abstract Class / Interface...', category: '.NET' },
        'shinobi.refactor.extractClass': { title: 'Extract Class...', category: '.NET' },
        'shinobi.refactor.moveTypeNamespace': { title: 'Move Type to Namespace...', category: '.NET' },
        'shinobi.refactor.changeSignature': { title: 'Change Signature...', category: '.NET' },
        'shinobi.refactor.extractSuperclass': { title: 'Extract Superclass...', category: '.NET' },
        'shinobi.generateTypeScriptInterface': { title: 'Generate TypeScript Interface', category: '.NET' },
    },
    support: {
        'shinobi.reportIssue': { title: 'Report Issue...', category: '.NET' },
    },
    diagnostics: {
        'shinobi.errorList.show': { title: 'Show Error List', category: '.NET' },
    },
    'http-client': {
        'shinobi.http.sendRequest': { title: 'Send Request', category: 'HTTP', registeredIn: 'src/features/httpClient/entry.ts' },
        'shinobi.http.selectEnvironment': { title: 'Select Environment', category: 'HTTP', registeredIn: 'src/features/httpClient/entry.ts' },
    },
    endpoints: {
        'shinobi.endpoints.generateRequest': { title: 'Generate Request', icon: '$(add)', registeredIn: 'src/features/endpoints/entry.ts' },
        'shinobi.endpoints.refresh': { title: 'Refresh', icon: '$(refresh)', registeredIn: 'src/features/endpoints/entry.ts' },
    },
} as const satisfies Record<string, CommandManifest>;
