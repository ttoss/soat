/**
 * Deterministic time operators for the shared JSON Logic engine. A time is an
 * ISO 8601 date-time string with an explicit UTC offset (`Z` or `±HH:MM`): one
 * without an offset would read in the server's zone, so it is refused. There
 * is no `now`: the caller passes the current time as input.
 */

const ISO_TIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-](\d{2}):(\d{2}))$/i;

const daysInMonth = (args: { year: number; month: number }): number => {
  return new Date(Date.UTC(args.year, args.month, 0)).getUTCDate();
};

/**
 * `Date.parse` rolls an out-of-range field over (`02-30` reads as `03-02`), so
 * every field is checked against its calendar range first.
 */
const hasValidDate = (match: RegExpExecArray): boolean => {
  const [, year, month, day] = match.map(Number);
  return (
    month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth({ year, month })
  );
};

/** An absent second or offset (`Z`) is a field in range. */
const hasValidClock = (match: RegExpExecArray): boolean => {
  const [hour, minute, second, offsetHour, offsetMinute] = match
    .slice(4)
    .map((field) => {
      return field === undefined ? 0 : Number(field);
    });
  return (
    hour <= 23 &&
    minute <= 59 &&
    second <= 59 &&
    offsetHour <= 23 &&
    offsetMinute <= 59
  );
};

const hasValidFields = (match: RegExpExecArray): boolean => {
  return hasValidDate(match) && hasValidClock(match);
};

const readTime = (args: { operator: string; value: unknown }): number => {
  const match =
    typeof args.value === 'string' ? ISO_TIME.exec(args.value) : null;
  const time = match && hasValidFields(match) ? Date.parse(match[0]) : NaN;
  if (!Number.isFinite(time)) {
    throw new Error(
      `${args.operator} needs an ISO 8601 time with a UTC offset, got ${JSON.stringify(args.value) ?? 'undefined'}.`
    );
  }
  return time;
};

const readPair = (args: {
  operator: string;
  form: string;
  value: unknown;
}): [unknown, unknown] => {
  if (!Array.isArray(args.value) || args.value.length !== 2) {
    throw new Error(`${args.operator} takes ${args.form}.`);
  }
  return [args.value[0], args.value[1]];
};

/**
 * `{ "time_add": [time, seconds] }`: `time` offset by `seconds` (negative to
 * go back), in the canonical UTC form `YYYY-MM-DDTHH:mm:ss.sssZ`, so two
 * results compare correctly with `<` and `>`.
 */
export const timeAdd = (args: {
  readNumber: (args: { operator: string; value: unknown }) => number;
}) => {
  return (value: unknown): string => {
    const operator = 'time_add';
    const [rawTime, rawSeconds] = readPair({
      operator,
      form: '[time, seconds]',
      value,
    });
    const time = readTime({ operator, value: rawTime });
    const seconds = args.readNumber({ operator, value: rawSeconds });
    const result = new Date(time + seconds * 1000);
    if (!Number.isFinite(result.getTime())) {
      throw new Error(
        `${operator} result is outside the representable range, got ${JSON.stringify(rawSeconds)} seconds.`
      );
    }
    return result.toISOString();
  };
};

/** `{ "time_diff": [a, b] }`: `a` minus `b`, in seconds. */
export const timeDiff = (value: unknown): number => {
  const operator = 'time_diff';
  const [a, b] = readPair({ operator, form: '[time, time]', value });
  return (
    (readTime({ operator, value: a }) - readTime({ operator, value: b })) / 1000
  );
};
