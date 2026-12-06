import { IAM_CONDITIONS } from './iamEngine';

export { ACTOR_ID_VARIABLE } from './iamEngine';

export const RESOURCE_TYPE_KEY = IAM_CONDITIONS.resourceTypeKey;

/** A key outside the `iam:` namespace is an action key (`tasks:Transition`). */
export const isActionConditionKey = IAM_CONDITIONS.isActionConditionKey;

export const resourceTagKey = IAM_CONDITIONS.resourceTagKey;

export const requestTagKey = IAM_CONDITIONS.requestTagKey;

/** Whether any statement of `sets` reads one of these request tags. */
export const namesRequestTag = IAM_CONDITIONS.namesRequestTag;
