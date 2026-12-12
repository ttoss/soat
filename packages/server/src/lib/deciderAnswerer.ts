import { DomainError } from '../errors';
import {
  assertDeciderAgentToolLess,
  type DeciderAgentRow,
  findDeciderAgent,
} from './deciderAgent';
import {
  assertDeciderToolCallable,
  type DeciderToolRow,
  findDeciderTool,
} from './deciderTool';
import { isPlainObject } from './plainObject';
import { type CarriedAction, startOf } from './writerRule';

/**
 * Who answers a decider's or an inline decision's questions: a tool-less
 * agent, a callable tool, or a person through
 * `POST /decisions/{decision_id}/answer`.
 */

export const ANSWERER_TYPES = ['agent', 'tool', 'person'] as const;

export type AnswererType = (typeof ANSWERER_TYPES)[number];

/** The answerer on the wire: `id` names the agent or tool, never a person. */
export type WireAnswerer = { type: AnswererType; id?: string };

export type ResolvedAnswerer =
  | { type: 'agent'; agent: DeciderAgentRow; tool: null }
  | { type: 'tool'; agent: null; tool: DeciderToolRow }
  | { type: 'person'; agent: null; tool: null };

const isAnswererType = (value: unknown): value is AnswererType => {
  return ANSWERER_TYPES.some((type) => {
    return type === value;
  });
};

/** The answerer a decider row holds: the backend set, or a person. */
export const answererOf = (row: {
  agent: { publicId: string } | null;
  tool: { publicId: string } | null;
}): WireAnswerer => {
  if (row.agent) return { type: 'agent', id: row.agent.publicId };
  if (row.tool) return { type: 'tool', id: row.tool.publicId };
  return { type: 'person' };
};

/**
 * Reads `answerer` and resolves the agent or tool it names in the project,
 * held to the backend rules. Shared by the routes and the formation module.
 */
export const resolveAnswerer = async (args: {
  projectId: number;
  answerer: unknown;
}): Promise<ResolvedAnswerer> => {
  const { answerer } = args;
  if (!isPlainObject(answerer) || !isAnswererType(answerer.type)) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `answerer is required: { type: ${ANSWERER_TYPES.join(' | ')}, id }.`
    );
  }
  if (answerer.type === 'person') {
    if (answerer.id !== undefined) {
      throw new DomainError(
        'VALIDATION_FAILED',
        'answerer.id names an agent or a tool; a person answerer takes none.'
      );
    }
    return { type: 'person', agent: null, tool: null };
  }
  if (answerer.type === 'agent') {
    const agent = await findDeciderAgent({
      projectId: args.projectId,
      agentPublicId: answerer.id,
    });
    assertDeciderAgentToolLess(agent);
    return { type: 'agent', agent, tool: null };
  }
  const tool = await findDeciderTool({
    projectId: args.projectId,
    toolPublicId: answerer.id,
  });
  assertDeciderToolCallable(tool);
  return { type: 'tool', agent: null, tool };
};

/** What answering starts: the agent or the tool; a person starts nothing. */
export const answererStarts = (args: {
  agent: { publicId: string } | null;
  tool: { publicId: string } | null;
}): CarriedAction[] => {
  if (args.agent) return [startOf({ type: 'agent', id: args.agent.publicId })];
  if (args.tool) return [startOf({ type: 'tool', id: args.tool.publicId })];
  return [];
};
