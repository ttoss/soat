import { generateText } from 'ai';
import createDebug from 'debug';

import { resolveCompletionModel } from './completionModel';
import { meterCompletion, routedMaxRetries } from './modelRoutes';
import { checkGenerationQuota, quotaBreachError } from './quotaEnforcement';

const log = createDebug('naturali-engine:memory-extraction');

/**
 * Runs the fact-extraction completion as a plain text completion — no tools,
 * no knowledge injection — so the extraction prompt cannot trigger agent side
 * effects.
 *
 * Provider/model resolution (including the project-scope check for
 * `aiProviderId` overrides) is shared via `resolveCompletionModel`.
 *
 * Kept in its own module so tests can replace the LLM boundary with
 * `jest.spyOn` while the orchestration in `memoryExtraction.ts` runs for real.
 */
export const runExtractionCompletion = async (args: {
  agentId: string;
  projectIds?: number[];
  prompt: string;
  aiProviderId?: string;
  model?: string;
}): Promise<string> => {
  const resolved = await resolveCompletionModel({
    agentId: args.agentId,
    projectIds: args.projectIds,
    aiProviderId: args.aiProviderId,
    model: args.model,
  });
  const breach = await checkGenerationQuota({
    agentId: args.agentId,
    projectIds: args.projectIds,
  });
  if (breach) throw quotaBreachError(breach);

  log(
    'runExtractionCompletion: agentId=%s model=%s',
    args.agentId,
    resolved.modelName
  );

  const { text, usage } = await generateText({
    model: resolved.model,
    prompt: args.prompt,
    temperature: 0,
    // A routed model owns every attempt itself (see `routedMaxRetries`).
    maxRetries: routedMaxRetries(resolved.model),
  });

  // Extraction is a real provider call, so it meters like any other — against
  // the target that actually served when it ran through a route.
  meterCompletion({
    model: resolved.model,
    fallback: resolved.attribution,
    source: 'memory_extraction',
    projectId: resolved.projectId,
    agentId: resolved.agentDbId,
    usage,
  });

  return text;
};
