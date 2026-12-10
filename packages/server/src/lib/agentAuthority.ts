import { db } from '../db';
import { type AgentRunAs, readAgentRunAs } from './agentRunAs';
import { resolveCarriedPolicies } from './attachedPolicies';
import type { DeniedPrincipal } from './authorizationDenial';
import type { OwnedPolicy, PolicyDocument } from './iam';

/** One document capping every call of an agent's turn. */
export type AgentCap = { by: DeniedPrincipal; policy: PolicyDocument };

/**
 * An agent's `policy_ids` resolved for one turn, carried with the agent's
 * public id so a refusal names whose policies denied, and what they are
 * (`runAs`). Under `agent`, the turn's whole grant inside `projectPublicId`
 * is the `policy_ids` of the version it serves (`version`, null for the live
 * row), read live for `actorId`. `caps` hold every call in
 * both modes: the agent's `policy_ids` and its owner project's
 * `agent_policy_ids`, read through the helpers below. `agentId: null` only
 * where the agent no longer resolves.
 */
export type AgentAuthority =
  | {
      runAs: 'caller';
      agentId: string | null;
      caps: AgentCap[];
    }
  | {
      runAs: 'agent';
      agentId: string;
      actorId: string | null;
      version: number | null;
      caps: AgentCap[];
      projectPublicId: string;
      /** The owner project whose `agent_policy_ids` cap the turn. */
      capProject: string;
    };

/** Policies as one document, for a cap whose documents act together. */
const documentOf = (policies: OwnedPolicy[] | null): PolicyDocument | null => {
  if (policies === null) return null;
  return {
    statement: policies.flatMap(({ document }) => {
      return document.statement;
    }),
  };
};

/** The owner project's `agent_policy_ids`, bound to `actorId`. */
const resolveProjectCap = async (args: {
  ownerProjectId: number;
  actorId: string | null | undefined;
}): Promise<{ project: string; policy: PolicyDocument | null } | null> => {
  const project = await db.Project.findByPk(args.ownerProjectId, {
    attributes: ['publicId', 'agentPolicyIds'],
  });
  if (!project) return null;
  return {
    project: project.publicId,
    policy: documentOf(
      await resolveCarriedPolicies({
        carrier: 'projectAgentPolicyIds',
        policyIds: project.agentPolicyIds,
        actorId: args.actorId,
      })
    ),
  };
};

/**
 * The authority of agent `agentId` for a turn in `projectPublicId`, its
 * `policy_ids` and its owner project's `agent_policy_ids` bound to `actorId`.
 */
export const resolveAgentAuthority = async (args: {
  agentId: string;
  runAs: unknown;
  policyIds: unknown;
  actorId: string | null | undefined;
  projectPublicId: string;
  /** The project the agent belongs to: a shared agent's owner. */
  ownerProjectId: number;
  /** The archived version the turn serves; absent for the live row. */
  servedVersion?: number | null;
}): Promise<AgentAuthority> => {
  const runAs: AgentRunAs = readAgentRunAs(args.runAs);
  const [policies, cap] = await Promise.all([
    resolveCarriedPolicies({
      carrier: runAs === 'agent' ? 'agentRunAsAgent' : 'agentRunAsCaller',
      policyIds: args.policyIds,
      actorId: args.actorId,
    }),
    resolveProjectCap(args),
  ]);
  const policy = documentOf(policies);
  const caps: AgentCap[] = [];
  if (policy) {
    caps.push({ by: { type: 'agent', id: args.agentId }, policy });
  }
  if (cap?.policy) {
    caps.push({
      by: { type: 'project', id: cap.project },
      policy: cap.policy,
    });
  }
  if (runAs === 'caller') return { runAs, agentId: args.agentId, caps };
  return {
    runAs,
    agentId: args.agentId,
    actorId: args.actorId ?? null,
    version: args.servedVersion ?? null,
    caps,
    projectPublicId: args.projectPublicId,
    capProject: cap?.project ?? args.projectPublicId,
  };
};

/** The authority of an agent that no longer resolves: it allows nothing. */
export const unresolvedAgentAuthority = (
  agentId: string | null
): AgentAuthority => {
  return {
    runAs: 'caller',
    agentId,
    caps: [
      {
        by: { type: 'agent', id: agentId },
        policy: {
          statement: [{ effect: 'Deny', action: ['*'], resource: ['*'] }],
        },
      },
    ],
  };
};

/** The agent a turn acts as: set only under `run_as: agent`. */
export const actingAgentOf = (authority: AgentAuthority): string | null => {
  return authority.runAs === 'agent' ? authority.agentId : null;
};

/** The agent's own `policy_ids`, when it carries any. */
export const agentPolicyOf = (
  authority: AgentAuthority
): PolicyDocument | null => {
  return (
    authority.caps.find(({ by }) => {
      return by.type === 'agent';
    })?.policy ?? null
  );
};

/** The owner project's `agent_policy_ids`, when it sets any. */
export const projectCapOf = (authority: AgentAuthority): AgentCap | null => {
  return (
    authority.caps.find(({ by }) => {
      return by.type === 'project';
    }) ?? null
  );
};
