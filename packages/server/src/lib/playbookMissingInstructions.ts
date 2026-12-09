import type { PlaybookDefinition } from './playbookDefinition';

export type PlaybookMissingInstruction = {
  case_id: string;
  node_id: string | null;
  text: string;
};

/**
 * The instructions an agent follows while asking for `waves`: per case, in
 * the order the waves first name it, the playbook's own then each listed
 * node's. The read's own case is always covered, waves or not.
 */
export const missingInstructions = (args: {
  caseId: string;
  waves: { case_id: string; node_id: string }[][];
  definitions: ReadonlyMap<string, PlaybookDefinition>;
}): PlaybookMissingInstruction[] => {
  const nodesByCase = new Map<string, Set<string>>();
  for (const input of args.waves.flat()) {
    const nodes = nodesByCase.get(input.case_id) ?? new Set<string>();
    nodes.add(input.node_id);
    nodesByCase.set(input.case_id, nodes);
  }
  if (!nodesByCase.has(args.caseId)) nodesByCase.set(args.caseId, new Set());

  return [...nodesByCase].flatMap(([caseId, nodeIds]) => {
    const definition = args.definitions.get(caseId);
    if (!definition) return [];
    const byId = new Map(
      definition.nodes.map((node) => {
        return [node.id, node];
      })
    );
    return [
      { node_id: null, text: definition.instructions },
      ...[...nodeIds].map((nodeId) => {
        return { node_id: nodeId, text: byId.get(nodeId)?.instructions };
      }),
    ].flatMap(({ node_id, text }) => {
      return text === undefined ? [] : [{ case_id: caseId, node_id, text }];
    });
  });
};
