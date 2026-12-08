import type { AiProviderSlug } from '@naturali/engine-postgresdb';
import type { LanguageModelMiddleware } from 'ai';
import { APICallError } from 'ai';
import createDebug from 'debug';

import { loggableError } from './loggableError';
import { isFetchFailure } from './providerError';
import { withheldVendorFault } from './replayRefusal';
import { admitSharedCall } from './shareCaps';

const log = createDebug('naturali-engine:shares');

const SHARED_FAILURE = 'The shared AI provider failed to answer.';

const sharedFailure = (args: { error: unknown; isRetryable: boolean }) => {
  return withheldVendorFault({
    error: args.error,
    message: SHARED_FAILURE,
    shared: true,
    isRetryable: args.isRetryable,
  });
};

/** What the runtime's error log names a shared provider's failing call by. */
type SharedCall = {
  providerPublicId: string;
  /** The vendor the call went to: a forwarded alias's target's. */
  vendor: AiProviderSlug;
  /** The name the grantee asked for. */
  model: string;
  /** The id the vendor was asked for. */
  vendorModel: string;
};

const logFailure = (args: {
  call: SharedCall;
  what: 'failed' | 'streamed an error';
  error: unknown;
}) => {
  const { providerPublicId, ...named } = args.call;
  // eslint-disable-next-line no-console
  console.error(`shared AI provider ${providerPublicId} ${args.what}:`, {
    ...named,
    fault: loggableError(args.error),
  });
};

/**
 * The vendor's status and body belong to the publisher, whose credential and
 * endpoint they describe: the grantee gets a retryable-or-not failure and the
 * refusal's classified cause only, and the detail goes to the runtime's error
 * log.
 */
const withheld = (args: { error: unknown; call: SharedCall }): unknown => {
  const fromVendor =
    APICallError.isInstance(args.error) || isFetchFailure(args.error);
  if (!fromVendor) return args.error;
  logFailure({ call: args.call, what: 'failed', error: args.error });
  return sharedFailure({
    error: args.error,
    isRetryable: APICallError.isInstance(args.error)
      ? args.error.isRetryable
      : true,
  });
};

/**
 * A model built from a provider another project shares with `grantee`: each
 * call counts against the share's cap before it leaves, and a vendor failure
 * reaches the grantee without the vendor's detail.
 */
export const throughShare = (
  args: SharedCall & { grantee: number }
): LanguageModelMiddleware => {
  const { grantee, ...call } = args;
  const admit = async () => {
    log('throughShare: provider=%s grantee=%d', call.providerPublicId, grantee);
    await admitSharedCall({
      resourceType: 'ai_provider',
      resourceId: call.providerPublicId,
      projectId: grantee,
    });
  };
  const hide = (error: unknown): unknown => {
    return withheld({ error, call });
  };

  return {
    wrapGenerate: async ({ doGenerate }) => {
      await admit();
      try {
        return await doGenerate();
      } catch (error) {
        throw hide(error);
      }
    },
    wrapStream: async ({ doStream }) => {
      await admit();
      let streamed: Awaited<ReturnType<typeof doStream>>;
      try {
        streamed = await doStream();
      } catch (error) {
        throw hide(error);
      }
      return {
        ...streamed,
        stream: streamed.stream.pipeThrough(
          new TransformStream({
            transform: (part, controller) => {
              if (part.type !== 'error') {
                controller.enqueue(part);
                return;
              }
              logFailure({
                call,
                what: 'streamed an error',
                error: part.error,
              });
              controller.enqueue({
                ...part,
                error: sharedFailure({
                  error: part.error,
                  isRetryable: false,
                }),
              });
            },
          })
        ),
      };
    },
  };
};
