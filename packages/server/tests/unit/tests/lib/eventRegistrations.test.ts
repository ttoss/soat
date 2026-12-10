import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  findRegisteredEvent,
  registerEvents,
  unregisterEvents,
} from 'src/lib/eventCatalog';
import {
  initEventRegistrations,
  parseEventRegistrations,
} from 'src/lib/eventRegistrations';
import {
  IAM_REGISTRATIONS_CONFIG_ENV,
  parseIamRegistrationConfig,
  registerIamRegistrations,
  unregisterIamRegistrations,
} from 'src/lib/iamRegistrations';

// Parsed once at boot, where every rejection is a hard failure: a `lib/` test
// per the keep-list rule.

const IAM = {
  types: [
    { type: 'repository', parents: ['project'] },
    { type: 'pull_request_review', parents: ['repository'] },
  ],
  modules: [
    {
      module: 'repositories',
      resource_types: ['repository'],
      actions: [{ action: 'repositories:GetRepository' }],
    },
  ],
};

const REPOSITORY_EVENTS = {
  resource_type: 'repository',
  read_action: 'repositories:GetRepository',
  events: [
    {
      event: 'repositories.pull_request_merged',
      description: 'A pull request was merged.',
    },
  ],
};

const SESSION_EVENTS = {
  resource_type: 'session',
  read_action: 'agents:GetSession',
  events: [{ event: 'channels.message_received' }],
};

const parse = (events: unknown) => {
  return parseEventRegistrations({ config: { events }, source: 'cfg' });
};

beforeAll(() => {
  registerIamRegistrations({
    registrations: parseIamRegistrationConfig({ config: IAM, source: 'cfg' }),
  });
});

afterAll(() => {
  unregisterIamRegistrations({
    modules: ['repositories'],
    types: ['repository', 'pull_request_review'],
  });
});

describe('parseEventRegistrations', () => {
  test('reads each event with its resource type and read action', () => {
    expect(parse([REPOSITORY_EVENTS])).toEqual([
      {
        event: 'repositories.pull_request_merged',
        resourceType: 'repository',
        readAction: 'repositories:GetRepository',
        description: 'A pull request was merged.',
      },
    ]);
  });

  test('reads an event on a type named under its parent', () => {
    expect(parse([SESSION_EVENTS])).toEqual([
      {
        event: 'channels.message_received',
        resourceType: 'session',
        readAction: 'agents:GetSession',
        description: '',
      },
    ]);
  });

  test('a file without `events` registers none', () => {
    expect(
      parseEventRegistrations({ config: { modules: [] }, source: 'cfg' })
    ).toEqual([]);
  });

  test.each<[string, unknown, string]>([
    ['not an array', {}, '`events` must be an array'],
    [
      'an unknown type',
      [{ ...REPOSITORY_EVENTS, resource_type: 'pull_request' }],
      "resource type 'pull_request' is no SRN type an event is named on",
    ],
    [
      'a child type no event is named under its parent',
      [{ ...REPOSITORY_EVENTS, resource_type: 'collection_item' }],
      "resource type 'collection_item' is no SRN type an event is named on",
    ],
    [
      'a registered child type',
      [{ ...REPOSITORY_EVENTS, resource_type: 'pull_request_review' }],
      "resource type 'pull_request_review' is no SRN type an event is named on",
    ],
    [
      'an action not checked on the type',
      [{ ...REPOSITORY_EVENTS, read_action: 'agents:GetAgent' }],
      "read action 'agents:GetAgent' is no action checked on 'repository'",
    ],
    [
      'an unknown action',
      [{ ...REPOSITORY_EVENTS, read_action: 'repositories:ListRepositories' }],
      "read action 'repositories:ListRepositories' is no action checked on 'repository'",
    ],
    [
      'no events',
      [{ ...REPOSITORY_EVENTS, events: [] }],
      '`events` must be a non-empty array',
    ],
    [
      'a name outside the event grammar',
      [{ ...REPOSITORY_EVENTS, events: [{ event: 'merged' }] }],
      "event 'merged' must be <namespace>.<verb>",
    ],
  ])('refuses %s', (_label, events, message) => {
    expect(() => {
      return parse(events);
    }).toThrow(message);
  });
});

describe('registerEvents', () => {
  test('refuses a built-in event name', () => {
    expect(() => {
      return registerEvents({
        events: parse([
          { ...REPOSITORY_EVENTS, events: [{ event: 'documents.created' }] },
        ]),
      });
    }).toThrow("event 'documents.created' is a built-in event");
  });

  test('refuses an event registered twice', () => {
    expect(() => {
      return registerEvents({
        events: parse([REPOSITORY_EVENTS, REPOSITORY_EVENTS]),
      });
    }).toThrow(
      "event 'repositories.pull_request_merged' is already registered"
    );
    expect(findRegisteredEvent('repositories.pull_request_merged')).toBe(
      undefined
    );
  });
});

describe('initEventRegistrations', () => {
  afterEach(() => {
    delete process.env[IAM_REGISTRATIONS_CONFIG_ENV];
    unregisterEvents({ events: ['repositories.pull_request_merged'] });
  });

  test('registers the events the configured file declares', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'event-reg-'));
    const file = path.join(dir, 'iam.json');
    fs.writeFileSync(
      file,
      JSON.stringify({ ...IAM, events: [REPOSITORY_EVENTS] })
    );
    process.env[IAM_REGISTRATIONS_CONFIG_ENV] = file;

    initEventRegistrations();

    expect(findRegisteredEvent('repositories.pull_request_merged')).toEqual(
      expect.objectContaining({ readAction: 'repositories:GetRepository' })
    );
  });

  test('registers none when no file is configured', () => {
    initEventRegistrations();

    expect(findRegisteredEvent('repositories.pull_request_merged')).toBe(
      undefined
    );
  });
});
