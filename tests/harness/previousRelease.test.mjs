import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  previousRelease,
  publishedImageOf,
  RELEASE_REPOSITORIES,
} from '../../scripts/previousRelease.mjs';

const changelog = [
  '# Change Log',
  '',
  '# [0.116.0](https://github.com/naturali-ai/engine/compare/v0.115.0...v0.116.0) (2026-11-17)',
  '',
  '## [0.115.1](https://github.com/naturali-ai/engine/compare/v0.115.0...v0.115.1) (2026-11-17)',
  '',
  '# [0.115.0](https://github.com/naturali-ai/engine/compare/v0.114.0...v0.115.0) (2026-11-16)',
  '',
  '# [0.114.0](https://github.com/naturali-ai/engine/compare/v0.113.0...v0.114.0) (2026-11-16)',
].join('\n');

/** An image lookup that finds `versions` published under `repository`. */
const images = (versions, repository = 'naturali/engine') => {
  return async (version) => {
    return versions.includes(version) ? `${repository}:${version}` : null;
  };
};

const allImages = images(['0.114.0', '0.115.0', '0.115.1', '0.116.0']);

describe('previousRelease', () => {
  test('is the newest CHANGELOG version whose tag and image are published', async () => {
    assert.deepEqual(
      await previousRelease({
        changelog,
        tags: ['v0.114.0', 'v0.115.1', 'v0.116.0'],
        imageOf: allImages,
      }),
      { version: '0.116.0', image: 'naturali/engine:0.116.0' }
    );
  });

  test('skips a version the change adds before its tag exists', async () => {
    assert.deepEqual(
      await previousRelease({
        changelog,
        tags: ['v0.114.0', 'v0.115.0'],
        imageOf: allImages,
      }),
      { version: '0.115.0', image: 'naturali/engine:0.115.0' }
    );
  });

  test('skips a tagged version whose image is not yet published', async () => {
    assert.deepEqual(
      await previousRelease({
        changelog,
        tags: ['v0.114.0', 'v0.115.1', 'v0.116.0'],
        imageOf: images(['0.114.0', '0.115.1']),
      }),
      { version: '0.115.1', image: 'naturali/engine:0.115.1' }
    );
  });

  test('never looks up the image of an untagged version', async () => {
    const asked = [];
    await previousRelease({
      changelog,
      tags: ['v0.115.0'],
      imageOf: async (version) => {
        asked.push(version);
        return `naturali/engine:${version}`;
      },
    });
    assert.deepEqual(asked, ['0.115.0']);
  });

  test('is the image where that release was published', async () => {
    assert.deepEqual(
      await previousRelease({
        changelog,
        tags: ['v0.116.0'],
        imageOf: images(['0.116.0'], 'acme/engine'),
      }),
      { version: '0.116.0', image: 'acme/engine:0.116.0' }
    );
  });

  test('ignores tags that name no CHANGELOG version', async () => {
    assert.deepEqual(
      await previousRelease({
        changelog,
        tags: ['v9.9.9', 'v0.114.0'],
        imageOf: allImages,
      }),
      { version: '0.114.0', image: 'naturali/engine:0.114.0' }
    );
  });
});

describe('previousRelease fails closed', () => {
  test('when no CHANGELOG version is tagged', async () => {
    await assert.rejects(
      previousRelease({ changelog, tags: ['v9.9.9'], imageOf: allImages }),
      /no published release/
    );
  });

  test('when no tagged version has an image', async () => {
    await assert.rejects(
      previousRelease({
        changelog,
        tags: ['v0.116.0'],
        imageOf: images([]),
      }),
      /no published release/
    );
  });

  test('when the image lookup fails', async () => {
    await assert.rejects(
      previousRelease({
        changelog,
        tags: ['v0.116.0'],
        imageOf: async () => {
          throw new Error('registry unreachable');
        },
      }),
      /registry unreachable/
    );
  });
});

describe('publishedImageOf', () => {
  test('asks each release repository in order and answers the first that has the tag', async () => {
    const asked = [];
    const imageOf = publishedImageOf({
      hasTag: async (args) => {
        asked.push(args.repository);
        return args.repository === RELEASE_REPOSITORIES.at(-1);
      },
    });
    assert.equal(
      await imageOf('0.116.0'),
      `${RELEASE_REPOSITORIES.at(-1)}:0.116.0`
    );
    assert.deepEqual(asked, RELEASE_REPOSITORIES);
  });

  test('is null when no release repository has the tag', async () => {
    const imageOf = publishedImageOf({
      hasTag: async () => {
        return false;
      },
    });
    assert.equal(await imageOf('0.116.0'), null);
  });

  test('releases publish to naturali/engine first', () => {
    assert.equal(RELEASE_REPOSITORIES[0], 'naturali/engine');
  });
});
