import {
  buildSrn as buildAnySrn,
  parseSrn,
  type SrnStep,
} from './generated/srn.js';
import type { BUILT_IN_SRN_TYPES } from './generated/srnTypes.js';

type Parent = string | null;

/** A deployment's SRN type, as its IAM registration file declares it. */
export type SrnTypeDeclaration = {
  readonly type: string;
  /** Types it may sit under; `null` is the top level. */
  readonly parents: readonly Parent[];
};

type DeclaredTable<D extends readonly SrnTypeDeclaration[]> = {
  [T in D[number] as T['type']]: { readonly parents: T['parents'] };
};

type WithDeclared<D extends readonly SrnTypeDeclaration[]> = Omit<
  typeof BUILT_IN_SRN_TYPES,
  keyof DeclaredTable<D>
> &
  DeclaredTable<D>;

/** The types of `Table` that may sit under `P`. */
type ChildOf<Table, P extends Parent> = {
  [K in keyof Table & string]: Table[K] extends {
    readonly parents: readonly (infer Q)[];
  }
    ? P extends Q
      ? K
      : never
    : never;
}[keyof Table & string];

/** `Steps` as `Table` places them: each under its parent, only the last without an id. */
type Chain<
  Table,
  Steps extends readonly SrnStep[],
  P extends Parent = null,
> = Steps extends readonly [
  infer Head extends SrnStep,
  ...infer Rest extends readonly SrnStep[],
]
  ? readonly [
      Rest extends readonly []
        ? { type: ChildOf<Table, P>; id?: string }
        : { type: ChildOf<Table, P>; id: string },
      ...Chain<Table, Rest, Head['type']>,
    ]
  : Steps extends readonly []
    ? readonly []
    : readonly { type: keyof Table & string; id?: string }[];

/**
 * Builds a name from its containment chain, root first, typed on `Table`: a
 * type it lacks, or one under a parent it does not allow, fails typecheck.
 */
export type SrnBuilder<Table> = <const Steps extends readonly SrnStep[]>(args: {
  steps: Steps & Chain<Table, Steps>;
}) => string;

/** Builds a name of the built-in types, root first. */
export const buildSrn: SrnBuilder<typeof BUILT_IN_SRN_TYPES> = (args) => {
  return buildAnySrn({ steps: [...args.steps] });
};

/**
 * A builder typed on the built-in types plus a deployment's declared ones.
 * Declarations known only at run time (`string` types) open every type.
 */
export const createSrnBuilder = <
  const Declared extends readonly SrnTypeDeclaration[],
>(_args: {
  types: Declared;
}): { buildSrn: SrnBuilder<WithDeclared<Declared>> } => {
  return {
    buildSrn: (built) => {
      return buildAnySrn({ steps: [...built.steps] });
    },
  };
};

/**
 * Parses a name or a path alias. Its step types stay `string`: any well-formed
 * type parses, and where a type may sit is checked by the server.
 */
export { parseSrn };
