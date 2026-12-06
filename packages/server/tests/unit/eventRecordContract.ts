import {
  droppedEventCount,
  eventBus,
  type NaturaliEngineEvent,
} from 'src/lib/eventBus';
import { eventNameType } from 'src/lib/eventPlacement';
import { isNaturaliEngineEventType } from 'src/lib/naturaliEngineEvents';
import { parseSrn } from 'src/lib/srn';
import { srnPlacementError } from 'src/lib/srnRegistry';

/**
 * Holds every event the suite emits to the payload contract `webhooks.md`
 * publishes: `data` is the record `GET` answers for `resource_type` /
 * `resource_id`, with any event-specific fact beside it, all snake_case.
 *
 * Observed on the bus rather than asserted per test, so an emitter no test
 * inspects is held to it too: any test that reaches an emit site checks it.
 *
 * Top-level keys only, the depth `responseContract` checks: below it sit the
 * record's opaque bags (`tags`, `metadata`, a task `payload`), whose keys are
 * whatever their writer chose.
 *
 * Every event's `name` is a placed name whose leaf is its resource, so a child
 * is named under its parent whichever emitter announced it, and an event
 * dropped for lack of that parent fails the test unless it expects the drop.
 */

/**
 * The key naming the record, when it is not `id`: a conversation message is
 * addressed by its document.
 */
const IDENTITY_KEY: Readonly<Record<string, string>> = {
  conversation_message: 'document_id',
};

const nameFinding = (event: NaturaliEngineEvent): string | null => {
  const parsed = parseSrn(event.name);
  if (!parsed.ok || parsed.value.kind !== 'name') return 'is not a name';
  const placement = srnPlacementError(parsed.value);
  if (placement) return placement;
  const leaf = parsed.value.steps[parsed.value.steps.length - 1];
  const id =
    event.resourceType === 'project' ? event.projectPublicId : event.resourceId;
  return leaf.type === eventNameType(event.resourceType) && leaf.id === id
    ? null
    : 'does not end in the resource';
};

const isCamelCase = (key: string): boolean => {
  return /[a-z][A-Z]/.test(key);
};

/** What is wrong with one event's `data`; empty when it holds the contract. */
export const eventRecordFindings = (event: NaturaliEngineEvent): string[] => {
  const where = `${event.type} (${event.resourceId})`;
  const misnamed = nameFinding(event);
  const named = misnamed ? [`${where}: name '${event.name}' ${misnamed}`] : [];

  // A user-authored `emit_event` name carries whatever its template wrote.
  if (!isNaturaliEngineEventType(event.type)) return named;

  const { data } = event;

  const findings = Object.keys(data)
    .filter(isCamelCase)
    .map((key) => {
      return `${where}: camelCase key '${key}'`;
    });

  const identityKey = IDENTITY_KEY[event.resourceType] ?? 'id';
  if (data[identityKey] !== event.resourceId) {
    findings.push(
      `${where}: data.${identityKey} is ${JSON.stringify(data[identityKey])}, not the resource_id`
    );
  }

  return [...named, ...findings];
};

/** Placement drops a test has asserted with {@link expectPlacementDrop}. */
let expectedPlacementDrops = 0;

/**
 * Runs `operation`, asserting it drops exactly one event for lack of its
 * parent: the one way a test lets the contract below accept such a drop.
 */
export const expectPlacementDrop = async (
  operation: () => Promise<unknown>
): Promise<void> => {
  const before = droppedEventCount({ stage: 'placement' });
  await operation();
  expect(droppedEventCount({ stage: 'placement' }) - before).toBe(1);
  expectedPlacementDrops += 1;
};

const placementFindings = (): string[] => {
  const unexpected =
    droppedEventCount({ stage: 'placement' }) - expectedPlacementDrops;
  if (unexpected <= 0) return [];
  expectedPlacementDrops += unexpected;
  return [
    `${unexpected} event(s) dropped at placement: a child event carries no parent id`,
  ];
};

/**
 * Registers the check on the surrounding suite. A finding fails the test
 * running when it is reported; an emit that lands after the file's last test
 * fails its `afterAll`.
 */
export const installEventRecordContract = (): void => {
  const findings: string[] = [];
  const listener = (event: NaturaliEngineEvent) => {
    findings.push(...eventRecordFindings(event));
  };

  const report = () => {
    const reported = [...findings.splice(0), ...placementFindings()];
    if (reported.length > 0) {
      throw new Error(`Event payload contract broken:\n${reported.join('\n')}`);
    }
  };

  // Re-attached per test: a test that clears the bus's listeners would
  // otherwise switch the check off for the rest of its file.
  beforeEach(() => {
    if (!eventBus.listeners('naturali-engine:event').includes(listener)) {
      eventBus.on('naturali-engine:event', listener);
    }
  });

  afterEach(report);

  afterAll(() => {
    eventBus.off('naturali-engine:event', listener);
    report();
  });
};
