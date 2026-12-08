import { Sequelize } from '@ttoss/postgresdb';

/**
 * Knowledge search's lexical channel matches `to_tsvector(<config>, content)`,
 * and every table it searches carries a GIN index over that expression. The
 * planner uses the index only when the query's expression and predicate are
 * these verbatim, so the server builds its match from the same constants.
 */

/** The text search configuration the index is built under. */
export const LEXICAL_INDEX_TEXT_SEARCH_CONFIG = 'simple';

/**
 * Texts longer than this are neither indexed nor lexically matched:
 * `to_tsvector` raises past 1 MB of lexemes, which would fail the write that
 * stores the text. Half the limit leaves room for lowercasing to grow it.
 */
export const LEXICAL_MAX_CONTENT_BYTES = 524288;

type Literal = ReturnType<typeof Sequelize.literal>;

/** The GIN index a lexically searched `content` column carries. */
export const lexicalContentIndex = (args: {
  table: string;
}): { name: string; using: string; fields: Literal[]; where: Literal } => {
  return {
    name: `${args.table}_content_lexical_gin_idx`,
    using: 'gin',
    fields: [
      Sequelize.literal(
        `to_tsvector('${LEXICAL_INDEX_TEXT_SEARCH_CONFIG}'::regconfig, content)`
      ),
    ],
    where: Sequelize.literal(
      `octet_length(content) <= ${LEXICAL_MAX_CONTENT_BYTES}`
    ),
  };
};

/**
 * A task's searchable text: its title and every string value of its payload,
 * at any depth. Keys, numbers and booleans are not text. `qualifier` names the
 * query's alias for `tasks`; the index leaves it out, and the planner matches
 * the two because both resolve to the same columns.
 */
export const taskSearchVectorSql = (args: {
  config: string;
  qualifier?: string;
}): string => {
  const column = (name: string) => {
    return args.qualifier ? `"${args.qualifier}".${name}` : name;
  };
  // Spelled as `pg_get_indexdef` reads the index back (`schemaDrift.test.ts`).
  return `((to_tsvector(${args.config}::regconfig, (${column('title')})::text) || json_to_tsvector(${args.config}::regconfig, ${column('payload')}, '["string"]'::jsonb)))`;
};

/** A payload past the content ceiling is left out, as a long `content` is. */
export const taskSearchSizeSql = (args: { qualifier?: string }): string => {
  const payload = args.qualifier ? `"${args.qualifier}".payload` : 'payload';
  return `octet_length(${payload}::text) <= ${LEXICAL_MAX_CONTENT_BYTES}`;
};

/** The GIN index the lexical channel of a task search reads. */
export const taskLexicalIndex = (): {
  name: string;
  using: string;
  fields: Literal[];
  where: Literal;
} => {
  return {
    name: 'tasks_search_lexical_gin_idx',
    using: 'gin',
    fields: [
      Sequelize.literal(
        taskSearchVectorSql({ config: `'${LEXICAL_INDEX_TEXT_SEARCH_CONFIG}'` })
      ),
    ],
    where: Sequelize.literal(taskSearchSizeSql({})),
  };
};
