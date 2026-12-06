import * as React from 'react';

import { apiFetch } from '@/api/client';

import { extractItems } from './specUtils';
import type { OpenApiSchema } from './types';

export type RefOption = { value: string; label: string };

// Fetches each referenced resource's collection. Shared by the create/edit form
// and the action modal so both render populated pickers rather than raw text.
export const useRefFieldOptions = ({
  schema,
  token,
}: {
  schema: OpenApiSchema | undefined;
  token: string;
}): Record<string, RefOption[]> => {
  const [refOptions, setRefOptions] = React.useState<
    Record<string, RefOption[]>
  >({});

  React.useEffect(() => {
    if (!schema?.properties || !token) return;

    const refFields = Object.entries(schema.properties).filter(
      ([, fieldSchema]) => {
        // Both scalar refs (single-select) and array refs (multi-select chips)
        // need their referenced resource's options fetched.
        return Boolean(fieldSchema['x-naturali-engine-ref']);
      }
    );
    if (refFields.length === 0) return;

    Promise.all(
      refFields.map(async ([name, fieldSchema]) => {
        const ref = fieldSchema['x-naturali-engine-ref']!;
        const result = await apiFetch<unknown>({
          url: `/api/v1/${ref}`,
          token,
        });
        if (!result.ok) return [name, []] as const;
        // List endpoints return the paginated envelope `{ data, total, … }`;
        // `extractItems` unwraps it (and still handles a bare array).
        const list = extractItems(result.data);
        const options: RefOption[] = list.map((item) => {
          return {
            value: String(item.id ?? ''),
            label: String(item.name ?? item.id ?? ''),
          };
        });
        return [name, options] as const;
      })
    ).then((entries) => {
      setRefOptions(Object.fromEntries(entries));
    });
  }, [schema, token]);

  return refOptions;
};
