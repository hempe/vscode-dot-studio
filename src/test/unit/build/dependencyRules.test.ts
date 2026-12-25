// Import directions that are not allowed (docs/roadmap.md 1.6, "A dependency-rule test"; the architecture review's
// findings). The imports that break a rule today are listed in dependencyRules.baseline.json: that list may only
// shrink. A new violation fails, and so does a listed one that no longer occurs (take it out of the baseline, so it
// cannot come back unnoticed). Each entry is `rule: from -> to`, paths relative to src/.
import { describe, expect, it } from "vitest";

import * as fs from 'fs';
import * as path from 'path';
import { builtinModules } from 'module';
import { ImportEdge, importGraph, productFiles } from './importGraph';
import { lazyFeatures } from './lazyFeatures';

const baselineFile = path.join(__dirname, 'dependencyRules.baseline.json');
const nodeModules = new Set(builtinModules.filter(name => !name.startsWith('_')));

/** Browser code: the React webviews (every folder of src/webview but the extension host's providers) */
const isBrowser = (file: string) => /^webview\/(?!providers\/)[^/]+\//.test(file);
const webviewApp = (file: string) => file.split('/')[1];
const area = (file: string) => file.split('/')[0];

/** The features that add their nodes to the Solution Explorer's tree through a contributor */
const TREE_FEATURES = ['nuget', 'grpc', 'serviceReferences', 'testing', 'aspire', 'diagnostics'];

interface Rule {
    name: string;
    /** Why, in the failure message */
    why: string;
    breaks(edge: ImportEdge): boolean;
}

const rules: Rule[] = [
    {
        name: 'webview-runtime',
        why: 'webview code runs in a browser: no vscode, no Node modules (CLAUDE.md)',
        breaks: edge => isBrowser(edge.from) && !edge.local && (edge.to === 'vscode' || nodeModules.has(edge.to)),
    },
    {
        name: 'webview-to-host',
        why: 'a webview imports its own folder, webview/shared and the message types in types/ only; pure code it shares with the extension host belongs in types/ or webview/shared',
        breaks: edge => isBrowser(edge.from) && edge.local && !isBrowser(edge.to) && area(edge.to) !== 'types',
    },
    {
        name: 'webview-to-webview',
        why: 'one webview does not import another one; shared code goes into webview/shared',
        breaks: edge => isBrowser(edge.from) && edge.local && isBrowser(edge.to)
            && webviewApp(edge.to) !== 'shared' && webviewApp(edge.to) !== webviewApp(edge.from),
    },
    {
        name: 'host-to-webview',
        why: 'extension host code does not import webview (browser) code; what both sides need goes into types/ or webview/shared',
        // types/ importing webview code is already contract-to-implementation
        breaks: edge => !isBrowser(edge.from) && area(edge.from) !== 'types' && edge.local && isBrowser(edge.to) && webviewApp(edge.to) !== 'shared',
    },
    {
        name: 'contract-to-implementation',
        why: 'the message types in types/ import only types/',
        breaks: edge => area(edge.from) === 'types' && edge.local && area(edge.to) !== 'types',
    },
    {
        name: 'services-to-providers',
        why: 'services, the model, parsers and handlers do not import the webview providers (panels); the provider calls the service',
        breaks: edge => ['services', 'core', 'parsers', 'handlers'].includes(area(edge.from)) && edge.local && edge.to.startsWith('webview/providers/'),
    },
    {
        name: 'core-to-features',
        why: 'the core model (core/) does not import feature services (debug, build, nuget, ...); only services/shared',
        breaks: edge => area(edge.from) === 'core' && edge.local
            && (['webview', 'features'].includes(area(edge.to)) || (edge.to.startsWith('services/') && !edge.to.startsWith('services/shared/'))),
    },
    {
        // No baseline: plan step 8 took the last such imports out of Project.ts; the features register their nodes instead
        name: 'core-to-tree-features',
        why: 'the core model knows no feature that adds tree nodes (NuGet, gRPC, service references, testing, Aspire, analyzers): it registers a contributor (services/solution/treeNodeContributors.ts, src/activation/contributions/treeNodes.ts)',
        breaks: edge => area(edge.from) === 'core' && edge.local
            && TREE_FEATURES.some(feature => edge.to.startsWith(`services/${feature}/`)),
    },
    {
        name: 'shared-to-features',
        why: 'services/shared is used by the features, it does not use them',
        breaks: edge => edge.from.startsWith('services/shared/') && edge.local
            && (['webview', 'features'].includes(area(edge.to)) || (edge.to.startsWith('services/') && !edge.to.startsWith('services/shared/'))),
    },
];

/**
 * A feature of lazyFeatures.ts that the activation loads: an import (not type-only, not `import()`) from a module
 * that extension.ts reaches the same way. The bundle test (webviewBundle.test.ts) checks the same in the built
 * bundle; this one names the import and runs without webpack.
 */
function lazyFeatureViolations(edges: ImportEdge[]): string[] {
    const runtime = new Map<string, string[]>();
    for (const edge of edges) {
        if (edge.local && !edge.typeOnly && !edge.dynamic) {
            runtime.set(edge.from, [...(runtime.get(edge.from) ?? []), edge.to]);
        }
    }
    const lazy = new Set(lazyFeatures);
    const reached = new Set<string>(['extension.ts']);
    const queue = ['extension.ts'];
    const violations: string[] = [];
    while (queue.length) {
        const file = queue.shift()!;
        for (const to of runtime.get(file) ?? []) {
            if (lazy.has(to)) {
                violations.push(`lazy-feature: ${file} -> ${to}`);
                continue;
            }
            if (!reached.has(to)) {
                reached.add(to);
                queue.push(to);
            }
        }
    }
    return violations;
}

function violations(): string[] {
    const edges = importGraph();
    const found = new Set<string>();
    for (const edge of edges) {
        for (const rule of rules) {
            if (rule.breaks(edge)) found.add(`${rule.name}: ${edge.from} -> ${edge.to}`);
        }
    }
    for (const violation of lazyFeatureViolations(edges)) found.add(violation);
    return [...found].sort();
}

describe('dependency rules', () => {
    const found = violations();
    const baseline: string[] = JSON.parse(fs.readFileSync(baselineFile, 'utf8'));

    it('read the product code', () => {
        expect(productFiles().length).toBeGreaterThan(300);
        expect(productFiles()).toContain('extension.ts');
    });

    it('every lazy feature exists', () => {
        expect(lazyFeatures.filter(file => !fs.existsSync(path.join(__dirname, '../../..', file)))).toEqual([]);
    });

    it('no import breaks a rule that is not in the baseline', () => {
        const known = new Set(baseline);
        const added = found.filter(violation => !known.has(violation)).map(violation => {
            const rule = rules.find(r => violation.startsWith(`${r.name}:`));
            return `${violation}  (${rule?.why ?? 'lazy features load through src/features/loaders.ts'})`;
        });
        expect(added).toEqual([]);
    });

    it('the baseline lists only violations that still occur (remove the fixed ones)', () => {
        const current = new Set(found);
        expect(baseline.filter(violation => !current.has(violation))).toEqual([]);
    });

    it('the core model imports no feature that adds tree nodes, not even one in the baseline', () => {
        expect(baseline.filter(violation => violation.startsWith('core-to-tree-features:'))).toEqual([]);
        expect(found.filter(violation => violation.startsWith('core-to-tree-features:'))).toEqual([]);
    });

    it('the baseline is sorted and has no duplicates', () => {
        expect(baseline).toEqual([...new Set(baseline)].sort());
    });
});

// Prints the violations for a new baseline: UPDATE_DEPENDENCY_BASELINE=1 npx vitest run dependencyRules. Only to take out
// fixed entries; a new violation is fixed, not added
if (process.env.UPDATE_DEPENDENCY_BASELINE === '1') {
    fs.writeFileSync(baselineFile, JSON.stringify(violations(), null, 2) + '\n');
}
