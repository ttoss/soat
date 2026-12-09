import type { Context } from 'src/Context';
import type { PlaybookKnowledgeQuery } from 'src/lib/playbookKnowledgeSearch';

type KnowledgeSearchBody = {
  node_id?: string;
  query?: string;
  limit?: number;
  min_score?: number;
  version?: number;
};

/** The body both knowledge-search routes share, read as sent. */
export const readKnowledgeSearchBody = (
  ctx: Context
): PlaybookKnowledgeQuery & { version?: number } => {
  const body = ctx.request.body as KnowledgeSearchBody;
  return {
    node: body.node_id,
    query: body.query,
    limit: body.limit,
    minScore: body.min_score,
    version: body.version,
  };
};
