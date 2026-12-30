import { registerTreeNodeContributor, TreeNodeContributor } from '../../services/solution/treeNodeContributors';
import { analyzerNodeContributor } from '../../services/diagnostics/analyzerNodes';
import { packageNodeContributor } from '../../services/nuget/packageNodes';
import { referenceNodeContributor } from '../../services/serviceReferences/referenceNodes';
import { connectedServicesContributor } from '../../services/serviceReferences/connectedServiceNodes';
import { testProjectContributor } from '../../services/testing/testProjectMarks';
import { aspireOrchestrationContributor } from '../../services/aspire/orchestration';

/**
 * What the features add to the Solution Explorer's tree (plan step 8: core/Project.ts knows none of them), registered by the activation
 * before a solution loads. The order is the order they are asked in: the first one that knows a node gives its children.
 */
export const treeNodeContributors: Record<string, TreeNodeContributor> = {
    diagnostics: analyzerNodeContributor,
    nuget: packageNodeContributor,
    // gRPC and OpenAPI references under Connected Services
    'reference-nodes': referenceNodeContributor,
    'service-references': connectedServicesContributor,
    testing: testProjectContributor,
    aspire: aspireOrchestrationContributor,
};

/** Registers the features' tree nodes; the function returned takes them out again */
export function registerTreeNodeContributors(): () => void {
    const unregister = Object.values(treeNodeContributors).map(registerTreeNodeContributor);
    return () => unregister.forEach(remove => remove());
}
