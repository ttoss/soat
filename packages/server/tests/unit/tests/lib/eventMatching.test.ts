import type { NaturaliEngineEvent } from 'src/lib/eventBus';
import {
  type EventFilter,
  matchesEventFilter,
  validateEventFilter,
} from 'src/lib/eventMatching';

/**
 * The event filter event triggers and webhooks share, as a pure function: the
 * dispatchers' wiring, and the read guard, are tested through the event flow
 * in `rest/triggerEventDispatch.test.ts` and `rest/webhookDelivery.test.ts`.
 */
const event: NaturaliEngineEvent = {
  id: '00000000-0000-4000-8000-000000000000',
  type: 'files.created',
  projectId: 1,
  projectPublicId: 'prj_a',
  resourceType: 'file',
  resourceId: 'file_1',
  name: 'srn:project/prj_a/file/file_1',
  path: '/reports/q1.pdf',
  data: { filename: 'cycle.txt', size: 3 },
  timestamp: '2026-11-10T00:00:00.000Z',
};

const filter = (overrides: Partial<EventFilter>): EventFilter => {
  return { events: ['*'], eventResources: null, eventData: null, ...overrides };
};

describe('matchesEventFilter', () => {
  test.each<[string, Partial<EventFilter>, boolean]>([
    ['an exact type', { events: ['files.created'] }, true],
    ['a prefix', { events: ['files.*'] }, true],
    ['another type', { events: ['files.deleted'] }, false],
    ['a name without the prefix dot', { events: ['filesab'] }, false],
    ['a prefix ending mid-segment', { events: ['file.*'] }, false],
    ['no patterns', { events: null }, false],
    [
      'a resource pattern',
      { eventResources: ['srn:project/prj_a/file/*'] },
      true,
    ],
    [
      'another resource',
      { eventResources: ['srn:project/prj_a/document/*'] },
      false,
    ],
    ['no resource pattern', { eventResources: [] }, false],
    ['an equal field', { eventData: { filename: 'cycle.txt' } }, true],
    ['an unequal field', { eventData: { filename: 'other.txt' } }, false],
    ['an absent field', { eventData: { owner: 'x' } }, false],
    ['in', { eventData: { filename: { in: ['cycle.txt', 'x'] } } }, true],
    ['a numeric range', { eventData: { size: { gt: 1, lte: 3 } } }, true],
    ['a range on another type', { eventData: { filename: { lt: 5 } } }, false],
    [
      'a string range',
      { eventData: { filename: { gte: 'cycle', lt: 'z' } } },
      true,
    ],
  ])('%s', (_label, overrides, expected) => {
    expect(matchesEventFilter({ filter: filter(overrides), event })).toBe(
      expected
    );
  });
});

describe('matchesEventFilter on names and paths', () => {
  const matches = (
    eventResources: string[],
    subject: Partial<NaturaliEngineEvent>
  ) => {
    return matchesEventFilter({
      filter: filter({ eventResources }),
      event: { ...event, ...subject },
    });
  };

  const moved = { path: '/archive/q1.pdf', previousPath: '/reports/q1.pdf' };

  test.each<[string, string, Partial<NaturaliEngineEvent>, boolean]>([
    ['the path alias', 'srn:project/prj_a/path/reports/*', {}, true],
    ['another folder', 'srn:project/prj_a/path/drafts/*', {}, false],
    ['a deeper path', 'srn:project/prj_a/path/reports/**/*', {}, true],
    ['the folder itself', 'srn:project/prj_a/path/reports', {}, true],
    ['the folder a move left', 'srn:project/prj_a/path/reports/*', moved, true],
    [
      'the folder a move entered',
      'srn:project/prj_a/path/archive/*',
      moved,
      true,
    ],
    [
      'a folder a move never touched',
      'srn:project/prj_a/path/drafts/*',
      moved,
      false,
    ],
  ])('a document event matches %s', (_label, pattern, subject, expected) => {
    expect(matches([pattern], subject)).toBe(expected);
  });

  const task: Partial<NaturaliEngineEvent> = {
    type: 'tasks.created',
    resourceType: 'task',
    resourceId: 'task_1',
    name: 'srn:project/prj_a/workflow/wf_1/task/task_1',
    path: undefined,
  };

  test.each<[string, string, boolean]>([
    ['its nested name', 'srn:project/prj_a/workflow/wf_1/task/task_1', true],
    ['its parent', 'srn:project/prj_a/workflow/wf_1', true],
    ['every parent', 'srn:project/prj_a/workflow/*/task/*', true],
    ['another parent', 'srn:project/prj_a/workflow/wf_2', false],
    ['the flat name', 'srn:project/prj_a/task/task_1', false],
  ])('a child event matches %s', (_label, pattern, expected) => {
    expect(matches([pattern], task)).toBe(expected);
  });
});

describe('validateEventFilter', () => {
  test.each<[string, Parameters<typeof validateEventFilter>[0]]>([
    [
      'a full filter',
      {
        events: ['files.*', 'orders.shipped'],
        eventResources: ['*', 'srn:project/prj_a/file/*'],
        eventData: { size: { gte: 1 } },
      },
    ],
    ['fields not sent', {}],
    ['fields cleared', { events: null, eventResources: null, eventData: null }],
    ['every event', { events: ['*'] }],
    ['an exact platform event', { events: ['files.created'] }],
  ])('accepts %s', (_label, args) => {
    expect(() => {
      validateEventFilter(args);
    }).not.toThrow();
  });

  test.each<
    [string, Parameters<typeof validateEventFilter>[0], string, RegExp]
  >([
    [
      'an empty events list',
      { events: [] },
      'VALIDATION_FAILED',
      /^events must be a non-empty list of event type patterns\.$/,
    ],
    [
      'events that is not a list',
      { events: 'files.*' },
      'VALIDATION_FAILED',
      /^events must be a non-empty list/,
    ],
    [
      'an empty events item',
      { events: ['files.*', ''] },
      'VALIDATION_FAILED',
      /^events must be a non-empty list/,
    ],
    [
      'an events item that is not a string',
      { events: [['files.*']] },
      'VALIDATION_FAILED',
      /^events must be a non-empty list/,
    ],
    [
      'a misspelt platform event',
      { events: ['files.creatd'] },
      'INVALID_EVENT_PATTERN',
      /^Invalid events item 'files\.creatd': 'files' is a platform event namespace and no registered event matches\.$/,
    ],
    [
      'a platform prefix no event extends',
      { events: ['files.creat.*'] },
      'INVALID_EVENT_PATTERN',
      /'files' is a platform event namespace/,
    ],
    [
      'a malformed pattern',
      { events: ['files.*.x*'] },
      'INVALID_EVENT_PATTERN',
      /^Invalid events item 'files\.\*\.x\*': expected '\*', 'prefix\.\*', or an event name like 'documents\.ingested'\.$/,
    ],
    [
      'a leading character outside a name',
      { events: ['-orders.shipped'] },
      'INVALID_EVENT_PATTERN',
      /expected '\*'/,
    ],
    [
      'a trailing character outside a name',
      { events: ['orders.shipped-'] },
      'INVALID_EVENT_PATTERN',
      /expected '\*'/,
    ],
    [
      'resources that are not a list',
      { eventResources: 'srn:project/prj_a/file/*' },
      'VALIDATION_FAILED',
      /^event_resources must be a list of SRN patterns\.$/,
    ],
    [
      'a resource that is not an SRN',
      { eventResources: ['file:*'] },
      'VALIDATION_FAILED',
      /^Invalid event_resources item 'file:\*': .+\.$/,
    ],
    [
      'an unordered range operand',
      { eventData: { size: { gt: true } } },
      'VALIDATION_FAILED',
      /^event_data filter 'size'/,
    ],
  ])('refuses %s', (_label, args, code, message) => {
    expect(() => {
      validateEventFilter(args);
    }).toThrow(
      expect.objectContaining({ code, message: expect.stringMatching(message) })
    );
  });

  test('a refused pattern names the item', () => {
    expect(() => {
      validateEventFilter({ events: ['orders.shipped-'] });
    }).toThrow(expect.objectContaining({ meta: { event: 'orders.shipped-' } }));
  });
});
