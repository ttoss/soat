/**
 * Process-wide environment the unit suite needs, applied by both entry points
 * that load `@naturali/engine-postgresdb`: `globalSetup` (which builds the template
 * schema once, in the Jest main process) and `setupTests` (which runs in every
 * worker before a test file is loaded).
 *
 * `EMBEDDING_DIMENSIONS` is the reason this is shared rather than set twice.
 * `@naturali/engine-postgresdb` reads it *at module load* to size every `vector` column,
 * so the value the template schema is built with and the value the workers run
 * with must be identical. If they diverged, every worker would clone a schema
 * whose vector width no test expects — and the failure would surface as
 * unrelated embedding assertions, far from the cause.
 */
export const applyTestEnv = () => {
  // `openai` rather than `ollama`, so OLLAMA_BASE_URL stays unset and
  // `agentModel`'s default-URL tests remain valid.
  process.env.EMBEDDING_PROVIDER = 'openai';
  process.env.EMBEDDING_MODEL = 'text-embedding-3-small';
  process.env.EMBEDDING_API_KEY = 'test-embedding-key';
  process.env.EMBEDDING_DIMENSIONS = '1024';
  process.env.SECRETS_ENCRYPTION_KEY = '0'.repeat(64);
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret';
  // bcrypt's floor: at the production cost every user a test creates or logs
  // in spends ~0.4s of CPU, a fifth of the suite.
  process.env.NATURALI_ENGINE_BCRYPT_ROUNDS = '4';
  // Egress is default-deny for non-public destinations, and nearly every tool
  // test points at loopback — so the suite declares it, as the smoke stack does
  // its containers. Tests asserting the *block* pass their own allowlist.
  // `example.com` is where this suite points every webhook and tool target. It
  // is allowlisted so the guard settles on the host entry instead of resolving
  // it — a test must not depend on the DNS the machine running it happens to
  // have.
  process.env.TOOL_EGRESS_ALLOWED_HOSTS =
    '127.0.0.1,localhost,::1,example.com,*.example.com';
  // Cleared, not defaulted: upload/download/callback URLs are built by prefixing
  // it, so a shell that exports one for its own use (a `naturali-engine` CLI session
  // against a deployment) silently rewrites those URLs and the assertions on
  // them fail — pointing at a real host, in a suite that reaches none.
  delete process.env.NATURALI_ENGINE_BASE_URL;
};
