import { db } from '../db';
import { emitCustomEvent, resolveProjectPublicId } from './eventBus';
import { applyInputMapping } from './jsonLogicMapping';
import { requireNodeField } from './orchestrationNodeFields';
import type { NodeExecutionResult } from './orchestrationNodeTypes';
import type { OrchestrationNode } from './orchestrations';

/**
 * Executes an `emit_event` node: emits an internal domain event of type
 * `eventType` carrying the input-mapped payload as the event `data`. It sends
 * nothing itself — a Webhook subscribed to that event type (in the run's
 * project) delivers it, so signing, retry, delivery tracking, and policy gating
 * are all the Webhooks module's job, not the graph's.
 *
 * Reactive and fire-and-forget, exactly like the run's own lifecycle events:
 * the node completes as soon as the event is emitted and the run neither blocks
 * on nor fails from any subscriber's delivery outcome. (For a synchronous call
 * whose failure must fail the run, use an `http` tool node instead.)
 */
export const executeEmitEventNode = async (args: {
  node: OrchestrationNode;
  state: Record<string, unknown>;
  projectId: number;
  runPublicId: string;
}): Promise<NodeExecutionResult> => {
  const { node, state, projectId, runPublicId } = args;
  const eventType = requireNodeField(node, 'eventType');

  const data = applyInputMapping(node.inputMapping, state);

  const [projectPublicId, run] = await Promise.all([
    resolveProjectPublicId({ projectId }),
    db.OrchestrationRun.findOne({
      where: { publicId: runPublicId },
      attributes: ['id'],
      include: [
        {
          model: db.Orchestration,
          as: 'orchestration',
          attributes: ['publicId'],
        },
      ],
    }),
  ]);
  // The name is the template author's, not naturali engine's, so this is the one emit
  // site that cannot draw from the event registry (`naturaliEngineEvents.ts`).
  emitCustomEvent({
    type: eventType,
    projectId,
    projectPublicId,
    resourceType: 'orchestration_run',
    resourceId: runPublicId,
    parentId: run?.orchestration?.publicId,
    data,
  });

  return {
    kind: 'artifact',
    artifact: { emitted: true, eventType },
  };
};
