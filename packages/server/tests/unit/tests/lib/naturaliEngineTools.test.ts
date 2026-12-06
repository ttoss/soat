import type * as NodeFs from 'node:fs';

import type { ToolDefinition } from 'src/lib/naturaliEngineTools';

// `naturaliEngineTools` loads OpenAPI specs from disk at import time. Only the external
// I/O it depends on — the three `node:fs` calls and `js-yaml` — is mocked here;
// the real derivation runs against the fake specs, so the assertions exercise
// genuine tool derivation (no internal-module mock).

describe('naturaliEngineTools', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  afterEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
    jest.unmock('node:fs');
    jest.unmock('js-yaml');
  });

  const loadNaturaliEngineTools = (): ToolDefinition[] => {
    const { naturaliEngineTools } = jest.requireActual(
      'src/lib/naturaliEngineTools'
    ) as {
      naturaliEngineTools: ToolDefinition[];
    };
    return naturaliEngineTools;
  };

  test('returns empty list when OpenAPI spec directory does not exist', async () => {
    jest.doMock('node:fs', () => {
      return {
        ...jest.requireActual<typeof NodeFs>('node:fs'),
        existsSync: jest.fn(() => {
          return false;
        }),
        readdirSync: jest.fn(),
        readFileSync: jest.fn(),
      };
    });

    expect(loadNaturaliEngineTools()).toEqual([]);
  });

  test('loads only yaml files, sorts filenames, and flattens path tools', async () => {
    jest.doMock('node:fs', () => {
      return {
        ...jest.requireActual<typeof NodeFs>('node:fs'),
        existsSync: jest.fn(() => {
          return true;
        }),
        readdirSync: jest.fn(() => {
          return ['b.yaml', 'ignore.json', 'a.yaml'];
        }),
        readFileSync: jest.fn((filePath: string) => {
          return filePath;
        }),
      };
    });

    jest.doMock('js-yaml', () => {
      return {
        load: jest.fn((content: string) => {
          if (content.includes('a.yaml')) {
            return {
              paths: {
                '/api/v1/a': { get: { operationId: 'getAThing' } },
              },
            };
          }
          return {
            paths: {
              '/api/v1/b': { post: { operationId: 'createBThing' } },
            },
          };
        }),
      };
    });

    // The real derivation turns each operation into
    // a tool named after its operationId (camelCase → kebab-case). `ignore.json`
    // is not a `.yaml` file, so it is never read; `a.yaml` sorts before `b.yaml`.
    const names = loadNaturaliEngineTools().map((tool) => {
      return tool.name;
    });
    expect(names).toEqual(['get-a-thing', 'create-b-thing']);
  });

  test('ignores a malformed yaml file and continues with other files', async () => {
    jest.doMock('node:fs', () => {
      return {
        ...jest.requireActual<typeof NodeFs>('node:fs'),
        existsSync: jest.fn(() => {
          return true;
        }),
        readdirSync: jest.fn(() => {
          return ['broken.yaml', 'good.yaml'];
        }),
        readFileSync: jest.fn((filePath: string) => {
          return filePath;
        }),
      };
    });

    jest.doMock('js-yaml', () => {
      return {
        load: jest.fn((content: string) => {
          if (content.includes('broken.yaml')) {
            throw new Error('bad yaml');
          }
          return {
            paths: { '/api/v1/ok': { get: { operationId: 'getOk' } } },
          };
        }),
      };
    });

    const names = loadNaturaliEngineTools().map((tool) => {
      return tool.name;
    });
    expect(names).toEqual(['get-ok']);
  });
});
