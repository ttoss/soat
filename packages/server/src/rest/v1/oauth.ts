import { Router } from '@ttoss/http-server';
import type { Context } from 'src/Context';
import { DomainError } from 'src/errors';
import { credentialNarrowed } from 'src/lib/authorizationDenial';
import type { ConsentSelection } from 'src/lib/oauthConsent';
import { buildConsentPolicy, buildConsentScopes } from 'src/lib/oauthConsent';
import { getPermissionCatalog } from 'src/lib/permissionCatalog';
import { getProject, listProjects } from 'src/lib/projects';
import {
  approvePendingAuthorization,
  PROJECT_SCOPE_PREFIX,
} from 'src/oauth/server';

import { requireAuth, requireCallerUser } from './helpers';

const oauthRouter = new Router<Context>();

const MCP_ACCESS_SCOPE = 'mcp:access';

const parseSelection = (value: unknown): ConsentSelection => {
  if (!value || typeof value !== 'object') {
    throw new DomainError('VALIDATION_FAILED', 'selection is required.');
  }
  const sel = value as Record<string, unknown>;

  if (sel.kind === 'all') {
    return { kind: 'all' };
  }
  if (sel.kind === 'modules') {
    if (!Array.isArray(sel.modules)) {
      throw new DomainError(
        'VALIDATION_FAILED',
        'selection.modules must be an array.'
      );
    }
    return { kind: 'modules', modules: sel.modules.map(String) };
  }
  if (sel.kind === 'actions') {
    if (!Array.isArray(sel.actions)) {
      throw new DomainError(
        'VALIDATION_FAILED',
        'selection.actions must be an array.'
      );
    }
    return { kind: 'actions', actions: sel.actions.map(String) };
  }

  throw new DomainError(
    'VALIDATION_FAILED',
    "selection.kind must be one of 'all', 'modules', 'actions'."
  );
};

/**
 * @openapi
 * /api/v1/oauth/consent-info:
 *   get:
 *     operationId: getOauthConsentInfo
 *     summary: Data for rendering the OAuth consent screen
 *     description: >
 *       Returns the projects the caller can grant access to and the full
 *       permission catalog (modules and their granular actions) used to render
 *       the three-tier permission selector in the app.
 *     tags: [OAuth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       '200':
 *         description: Consent screen data.
 *       '401':
 *         description: Unauthenticated.
 */
oauthRouter.get('/oauth/consent-info', async (ctx: Context) => {
  requireAuth(ctx);

  const projects = await listProjects({ authUser: ctx.authUser });
  const catalog = getPermissionCatalog();

  ctx.status = 200;
  ctx.body = {
    projects: projects.data.map((p) => {
      return { id: p.id, name: p.name };
    }),
    modules: catalog.modules,
  };
});

/**
 * @openapi
 * /api/v1/oauth/consent:
 *   post:
 *     operationId: createOauthConsent
 *     summary: Record a consent decision and resolve it into scopes + an IAM policy
 *     description: >
 *       Validates the chosen project and permission selection and returns the
 *       granted scopes and the project-scoped IAM policy document an issued
 *       access token would carry. The selection may grant all permissions,
 *       whole modules, or individual actions.
 *
 *       When `authorize_query` (the consent screen's query string, carrying
 *       the `consent_request` id `/authorize` redirected with) is supplied,
 *       the pending authorization request is approved once and
 *       `authorize_url` is returned: the `/authorize` URL carrying the
 *       one-time resume secret that redeems the approval, for the app to
 *       navigate to.
 *     tags: [OAuth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       '200':
 *         description: Resolved scopes/policy (and authorize_url when authorizing).
 *       '400':
 *         description: Invalid selection, or an `authorize_query` without `consent_request`.
 *       '401':
 *         description: Unauthenticated.
 *       '403':
 *         description: No access to the requested project, or `CREDENTIAL_NARROWED` when the credential is narrowed by anything but a project pin (its own `policy_ids`, a token, `On-Behalf-Of`).
 *       '404':
 *         description: The `consent_request` is unknown, expired or already approved.
 */
oauthRouter.post('/oauth/consent', async (ctx: Context) => {
  requireAuth(ctx);

  const body = ctx.request.body as {
    project_id?: string;
    selection?: unknown;
    authorize_query?: string;
  };

  if (!body.project_id || typeof body.project_id !== 'string') {
    throw new DomainError('VALIDATION_FAILED', 'project_id is required.');
  }

  // The consented token holds the user's grant ∩ the selection, so the
  // consenting credential may be pinned to the project but capped by nothing.
  if (ctx.authUser.narrowing !== 'none') {
    throw credentialNarrowed({ writing: 'an OAuth consent' });
  }
  await getProject({ id: body.project_id, authUser: ctx.authUser });

  const selection = parseSelection(body.selection);
  const granted = buildConsentScopes(selection);
  const policy = buildConsentPolicy({
    projectPublicId: body.project_id,
    selection,
  });

  const result: {
    project_id: string;
    scopes: string[];
    policy: typeof policy;
    authorize_url?: string;
  } = { project_id: body.project_id, scopes: granted, policy };

  // When completing an OAuth flow, approve the pending `/authorize` request
  // the consent screen was opened for and hand back the URL that redeems it.
  if (typeof body.authorize_query === 'string' && body.authorize_query.length) {
    const consentQuery = new URLSearchParams(body.authorize_query);
    if (!consentQuery.get('consent_request')) {
      throw new DomainError(
        'VALIDATION_FAILED',
        'authorize_query must include consent_request.'
      );
    }
    result.authorize_url = await approvePendingAuthorization({
      consentQuery,
      subject: requireCallerUser(ctx, 'oauth:Consent').publicId,
      scopes: [
        ...granted,
        MCP_ACCESS_SCOPE,
        `${PROJECT_SCOPE_PREFIX}${body.project_id}`,
      ],
    });
  }

  ctx.status = 200;
  ctx.body = result;
});

export { oauthRouter };
