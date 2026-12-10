/**
 * The answer's text as the model writes it: the deltas a streamed turn hands
 * its caller, whichever path runs the turn.
 */
import { streamText } from 'ai';

import type { AgentRunResult } from './agentGenerationTypes';
import { citationMarkupStripStream } from './citationMarkup';

/** Receives each text delta of a turn, in order. */
export type TextDeltaSink = (text: string) => void;

/**
 * The text a caller is streamed. Citation markup is stripped as the text
 * arrives, so the deltas add up to the answer the turn stores.
 */
export const answerTextStream = (args: {
  textStream: ReadableStream<string>;
  citesSources: boolean;
}): ReadableStream<string> => {
  return args.citesSources
    ? args.textStream.pipeThrough(citationMarkupStripStream())
    : args.textStream;
};

type Settled = { value: unknown } | { error: unknown };

const settle = async (value: PromiseLike<unknown>): Promise<Settled> => {
  try {
    return { value: await value };
  } catch (error) {
    return { error };
  }
};

/**
 * One model call that settles as `generateText` does, handing each text delta
 * to `onTextDelta` as it arrives. A failure `streamText` reports to `onError`
 * is thrown once the text ends, as `generateText` would throw it; `output`
 * throws on read, as `generateText`'s does.
 */
export const generateTextWithDeltas = async (args: {
  options: Parameters<typeof streamText>[0];
  onTextDelta: TextDeltaSink;
  citesSources: boolean;
}): Promise<AgentRunResult> => {
  const failure: { caught: boolean; error: unknown } = {
    caught: false,
    error: undefined,
  };
  const result = streamText({
    ...args.options,
    onError: ({ error }) => {
      failure.caught = true;
      failure.error = error;
    },
  });
  for await (const delta of answerTextStream({
    textStream: result.textStream,
    citesSources: args.citesSources,
  })) {
    args.onTextDelta(delta);
  }
  if (failure.caught) throw failure.error;
  args.options.abortSignal?.throwIfAborted();
  const [steps, response, responseMessages, text, finishReason, usage] =
    await Promise.all([
      result.steps,
      result.response,
      result.responseMessages,
      result.text,
      result.finishReason,
      result.usage,
    ]);
  const output =
    args.options.output === undefined ? null : await settle(result.output);
  return {
    steps,
    response,
    responseMessages,
    text,
    finishReason,
    usage,
    get output() {
      if (output === null) return text;
      if ('error' in output) throw output.error;
      return output.value;
    },
  };
};
