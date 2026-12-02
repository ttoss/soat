import {
  createFormationProjectPrice,
  deleteFormationProjectPrice,
  getFormationProjectPrice,
  updateFormationProjectPrice,
} from '../priceBookFormation';
import { toOptionalString } from '../resource-inputs/normalizers';
import { DEFAULT_PRICE_BOOK_ID } from '../srnNames';
import { defineFormationModule } from './defineFormationModule';

export const pricesFormationModule = defineFormationModule({
  resourceType: 'price',
  // Checked on the project's price book, as the project price routes are.
  authorization: {
    srnResourceType: 'price_book',
    srnResourceId: DEFAULT_PRICE_BOOK_ID,
    create: 'projects:ManageProjectPrices',
    update: 'projects:ManageProjectPrices',
    delete: 'projects:ManageProjectPrices',
  },
  resourceLabel: 'price',

  create: ({ properties, projectId }) => {
    return createFormationProjectPrice({
      projectId,
      provider: properties.provider as string,
      model: properties.model as string,
      component: properties.component as string,
      unit: properties.unit as string,
      // `unit_price` is required by the schema and validated above.
      unitPrice: properties.unit_price as number,
      meterType: toOptionalString(properties.meter_type),
      effectiveFrom: toOptionalString(properties.effective_from),
    });
  },

  update: async ({ properties, physicalResourceId }) => {
    await updateFormationProjectPrice({
      id: physicalResourceId,
      provider: toOptionalString(properties.provider),
      model: toOptionalString(properties.model),
      // All three required by the schema and type-checked above, on update as
      // on create.
      component: properties.component as string,
      unit: properties.unit as string,
      unitPrice: properties.unit_price as number,
      meterType: toOptionalString(properties.meter_type),
      effectiveFrom: toOptionalString(properties.effective_from),
    });
  },

  remove: ({ physicalResourceId }) => {
    return deleteFormationProjectPrice({ id: physicalResourceId });
  },

  fetch: ({ physicalResourceId }) => {
    return getFormationProjectPrice({ id: physicalResourceId });
  },

  // `effective_from` is a Date on the row and an ISO string in the template, so
  // this view is a mapping rather than a plain field selection.
  read: (price) => {
    return {
      provider: price.provider,
      model: price.model,
      component: price.component,
      unit: price.unit,
      unit_price: price.unit_price,
      meter_type: price.meter_type,
      effective_from: price.effective_from.toISOString(),
    };
  },
});
