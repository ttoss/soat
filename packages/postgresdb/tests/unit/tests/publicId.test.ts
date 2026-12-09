import { BASE62_ALPHABET, isPublicId } from '@ttoss/ids';

import {
  generatePublicId,
  PUBLIC_ID_PREFIXES,
} from '../../../src/utils/publicId';

const prefixes = Object.values(PUBLIC_ID_PREFIXES);

/**
 * Ids already stored are `{prefix}` and 16 base62 characters; every id minted
 * keeps that shape so the stored ones stay valid.
 */
describe('generatePublicId', () => {
  test.each(prefixes)(
    '%s ids are the prefix and 16 base62 characters',
    (prefix) => {
      const id = generatePublicId(prefix);

      expect(id).toMatch(new RegExp(`^${prefix}[A-Za-z0-9]{16}$`));
      expect(
        isPublicId({
          value: id,
          prefix: prefix.slice(0, -1),
          alphabet: BASE62_ALPHABET,
          length: 16,
        })
      ).toBe(true);
    }
  );

  test('two ids with one prefix differ', () => {
    expect(generatePublicId('file_')).not.toBe(generatePublicId('file_'));
  });
});
