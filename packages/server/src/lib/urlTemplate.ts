import { DomainError } from '../errors';

/**
 * A deployment setting templating a URL this server builds for a route another
 * host serves (a gateway re-rooting routes under a project). Read per call;
 * every reader is validated at boot by `loadBootConfig`.
 */
export const readUrlTemplate = (args: {
  env: string;
  placeholder: string;
  without: string;
}): string | undefined => {
  const value = process.env[args.env]?.trim();
  if (!value) return undefined;
  if (!value.includes(args.placeholder)) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `${args.env} must contain ${args.placeholder}: without it ${args.without}.`
    );
  }
  return value;
};

/** Each `{name}` of `values` in `template`, URL-encoded. */
export const fillUrlTemplate = (args: {
  template: string;
  values: Record<string, string>;
}): string => {
  return Object.entries(args.values).reduce((url, [name, value]) => {
    return url.replaceAll(`{${name}}`, encodeURIComponent(value));
  }, args.template);
};
