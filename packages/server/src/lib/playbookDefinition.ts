export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export type PlaybookNodeKind = 'collect' | 'execute' | 'confirm' | 'upstream';

export type PlaybookExecutorType =
  'agent' | 'tool' | 'decider' | 'workflow' | 'orchestration';

export type JsonSchema = { [key: string]: JsonValue };

/** `field` is `output[.path]` or `input.<name>[.path]` of the node named. */
export type PlaybookNodeSource = { node_id: string; field: string };

/** A field of the case itself. */
export type PlaybookCaseSource = { case: 'subject' };

export type PlaybookInputSource =
  'manual' | PlaybookNodeSource | PlaybookCaseSource;

/** The node an input reads, the playbook's one kind of edge. */
export const nodeSourceOf = (args: {
  source: PlaybookInputSource;
}): PlaybookNodeSource | null => {
  return typeof args.source === 'object' && 'node_id' in args.source
    ? args.source
    : null;
};

/** What a case is about: its actor, or a value its `schema` accepts. */
export type PlaybookSubject =
  | { per: 'actor'; description?: string }
  | { schema: JsonSchema; description?: string };

/** A boolean, or JSON Logic over the other inputs of the node, by name. */
export type PlaybookRequired = boolean | { [operator: string]: JsonValue };

export type PlaybookInput = {
  name: string;
  schema: JsonSchema;
  required: PlaybookRequired;
  description?: string;
  source: PlaybookInputSource;
};

/** A generation's per-call `knowledge_config`, in the wire casing. */
export type PlaybookKnowledge = { [field: string]: JsonValue };

export type PlaybookExecutor = {
  type: PlaybookExecutorType;
  id: string;
  /** A `tool` executor's action on a multi-action (`mcp`, `builtin`) tool. */
  operation_id?: string;
  /** JSON Logic over the node's inputs, as an orchestration's `input_mapping`. */
  input?: Record<string, JsonValue>;
};

/** The content type an export of each format must carry. */
export const PLAYBOOK_EXPORT_FORMATS = {
  csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  html: 'text/html',
  jpg: 'image/jpeg',
  json: 'application/json',
  md: 'text/markdown',
  pdf: 'application/pdf',
  png: 'image/png',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;

export type PlaybookExportFormat = keyof typeof PLAYBOOK_EXPORT_FORMATS;

export const isPlaybookExportFormat = (
  value: unknown
): value is PlaybookExportFormat => {
  return (
    typeof value === 'string' && Object.hasOwn(PLAYBOOK_EXPORT_FORMATS, value)
  );
};

export type PlaybookTransformation = {
  name: string;
  format: PlaybookExportFormat;
  tool: string;
};

/** Another playbook of the project a case of this one binds a case of. */
export type PlaybookUpstream = { name: string; playbook_id: string };

/** The node of the bound upstream case an `upstream` node pulls. */
export type PlaybookUpstreamRef = { name: string; node_id: string };

export type PlaybookNode = {
  /** Stable across versions: a case's values carry over by id. */
  id: string;
  title: string;
  description?: string;
  /** How the agent working a case handles this node. */
  instructions?: string;
  /** Merged over the definition's `knowledge`. */
  knowledge?: PlaybookKnowledge;
  kind: PlaybookNodeKind;
  final: boolean;
  inputs: PlaybookInput[];
  executor?: PlaybookExecutor;
  /** Only on an `upstream` node, which has no inputs and no executor. */
  upstream?: PlaybookUpstreamRef;
  transformations?: PlaybookTransformation[];
};

/** `upstreams` is absent, never empty, so a definition without one is unchanged. */
export type PlaybookDefinition = {
  /** Absent: each case names its subject freely. */
  subject?: PlaybookSubject;
  /** How the agent working a case handles this playbook. */
  instructions?: string;
  knowledge?: PlaybookKnowledge;
  upstreams?: PlaybookUpstream[];
  nodes: PlaybookNode[];
};

export type PlaybookFieldRef =
  | { root: 'output'; path: string }
  | { root: 'input'; name: string; path: string };

export const parseField = (args: {
  field: string;
}): PlaybookFieldRef | undefined => {
  const [root, ...rest] = args.field.split('.');

  if (root === 'output') {
    return { root, path: rest.join('.') };
  }

  const [name, ...path] = rest;

  if (root === 'input' && name) {
    return { root, name, path: path.join('.') };
  }

  return undefined;
};
