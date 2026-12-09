/**
 * The idempotency key of one attempt of a task's state dispatch:
 * `{task_id}:{entered_state_at}:{attempt}`, `entered_state_at` in epoch
 * milliseconds. A redelivery of the attempt sends the same key; a retry, or
 * another entry into the state, a new one.
 */
export const taskDispatchIdempotencyKey = (args: {
  taskPublicId: string;
  stateToken: number;
  attempt: number;
}): string => {
  return `${args.taskPublicId}:${args.stateToken}:${args.attempt}`;
};
