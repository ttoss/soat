import { EVENT_PARENT_TYPES } from 'src/lib/eventPlacement';
import { SOAT_EVENTS, type SoatResourceType } from 'src/lib/soatEvents';
import { BUILT_IN_SRN_TYPES } from 'src/lib/srnRegistry';

/**
 * An event is named and checked under its resource's parent, so the parent
 * each event type is placed under must be the one the registry places it.
 */
describe('EVENT_PARENT_TYPES', () => {
  // A conversation message is named by its document, not a type of its own.
  const UNNAMED: readonly SoatResourceType[] = ['conversation_message'];

  const eventTypes = (Object.keys(SOAT_EVENTS) as SoatResourceType[]).filter(
    (type) => {
      return !UNNAMED.includes(type);
    }
  );

  test('every resource type the bus carries is a registered type', () => {
    expect(
      eventTypes.filter((type) => {
        return BUILT_IN_SRN_TYPES[type] === undefined;
      })
    ).toEqual([]);
  });

  test('names the registry parent of exactly the child types', () => {
    const children = Object.fromEntries(
      eventTypes.flatMap((type) => {
        const { parents } = BUILT_IN_SRN_TYPES[type];
        if (parents.includes('project') || parents.includes(null)) return [];
        return [[type, parents]];
      })
    );
    expect(Object.keys(EVENT_PARENT_TYPES).sort()).toEqual(
      Object.keys(children).sort()
    );
    for (const [type, parent] of Object.entries(EVENT_PARENT_TYPES)) {
      expect(children[type]).toEqual([parent]);
    }
  });
});
