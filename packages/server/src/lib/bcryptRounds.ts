const ENV = 'NATURALI_ENGINE_BCRYPT_ROUNDS';

/** bcrypt's own bounds on the cost factor. */
const MIN_ROUNDS = 4;
const MAX_ROUNDS = 31;

export const DEFAULT_BCRYPT_ROUNDS = 12;

/**
 * The bcrypt cost every password is hashed at. Read per call;
 * `loadBootConfig` reads it at boot, so a malformed value stops the process.
 */
export const readBcryptRounds = (): number => {
  const raw = process.env[ENV];
  if (raw === undefined || raw === '') return DEFAULT_BCRYPT_ROUNDS;
  const rounds = Number(raw);
  if (!Number.isInteger(rounds) || rounds < MIN_ROUNDS || rounds > MAX_ROUNDS) {
    throw new Error(
      `${ENV} must be an integer from ${MIN_ROUNDS} to ${MAX_ROUNDS}, got '${raw}'`
    );
  }
  return rounds;
};
