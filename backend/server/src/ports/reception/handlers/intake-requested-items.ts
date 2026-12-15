import { createHash } from 'node:crypto';
import {
  INTAKE_FORM_ITEM_DESCRIPTION_MAX,
  INTAKE_FORM_REQUESTED_ITEMS_MAX,
  type IntakeFormConfigField,
} from '@recued/contracts';
import type { IntakeDraftItemRow } from '../../../storage/reception-intake-drafts.js';
import { htmlEscape } from './reception-page-render.js';

export const requestedItemInputNames = (fieldName: string) =>
  [`${fieldName}.description`, `${fieldName}.quantity`] as const;

// The browser posts native inputs in row order. It can still submit a single
// row with scripting disabled. The CSP admits only this fixed script.
export const REQUESTED_ITEMS_SCRIPT = `
for (const field of document.querySelectorAll('[data-requested-items]')) {
  const rows = field.querySelector('[data-item-rows]');
  const add = field.querySelector('[data-add-item]');
  const template = field.querySelector('template');
  const required = field.hasAttribute('data-items-required');
  const updateRow = row => {
    const [description, quantity] = row.querySelectorAll('input');
    const filled = Boolean(description.value.trim() || quantity.value);
    description.required = quantity.required = required || filled;
    description.setCustomValidity(filled && !description.value.trim() ? 'Enter an item description.' : '');
    quantity.setCustomValidity(quantity.value && !Number.isSafeInteger(Number(quantity.value))
      ? 'Enter a positive whole quantity.' : '');
  };
  const update = () => {
    add.disabled = rows.children.length >= ${INTAKE_FORM_REQUESTED_ITEMS_MAX};
    Array.from(rows.children).forEach((row, index) => {
      const label = 'Item ' + (index + 1);
      row.setAttribute('aria-label', label);
      const remove = row.querySelector('[data-remove-item]');
      remove.hidden = required && rows.children.length === 1;
      remove.setAttribute('aria-label', 'Remove ' + label.toLowerCase());
      updateRow(row);
    });
  };
  add.hidden = false;
  add.addEventListener('click', () => {
    rows.append(template.content.cloneNode(true));
    update();
    rows.lastElementChild.querySelector('input').focus();
  });
  rows.addEventListener('input', event => updateRow(event.target.closest('[data-item-row]')));
  rows.addEventListener('click', event => {
    if (!event.target.closest('[data-remove-item]')) return;
    const row = event.target.closest('[data-item-row]');
    const neighbor = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    update();
    (neighbor?.querySelector('input') || add).focus();
  });
  update();
}
`;

export const REQUESTED_ITEMS_SCRIPT_SOURCE =
  `'sha256-${createHash('sha256').update(REQUESTED_ITEMS_SCRIPT).digest('base64')}'`;

export const renderRequestedItemsField = (
  field: IntakeFormConfigField,
  description: string,
  saved: readonly IntakeDraftItemRow[] | undefined,
): string => {
  const [descriptionName, quantityName] = requestedItemInputNames(field.name).map(htmlEscape);
  const required = field.required ? ' required' : '';
  const renderRow = (item?: IntakeDraftItemRow): string => `<div class="rcp-intake-item" data-item-row role="group">
<label class="rcp-field"><span>Description</span><input name="${descriptionName}" type="text" maxlength="${INTAKE_FORM_ITEM_DESCRIPTION_MAX}" value="${htmlEscape(item?.description ?? '')}"${required}></label>
<label class="rcp-field"><span>Quantity</span><input name="${quantityName}" type="text" inputmode="numeric" pattern="[0-9]*[1-9][0-9]*" maxlength="16" title="Enter a positive whole quantity." value="${htmlEscape(item?.quantity ?? '')}"${required}></label>
<button type="button" class="rcp-button" data-remove-item hidden>Remove</button>
</div>`;
  return `<fieldset class="rcp-fieldset rcp-intake-items" data-requested-items${field.required ? ' data-items-required' : ''}>
<legend class="rcp-legend">${htmlEscape(field.label)}${field.required ? ' <span class="rcp-required">*</span>' : ''}</legend>
${description ? `<p class="rcp-meta">${htmlEscape(description)}</p>` : ''}
<div class="rcp-intake-item-rows" data-item-rows>${Array.isArray(saved) && saved.length ? saved.map(renderRow).join('') : renderRow()}</div>
<template>${renderRow()}</template>
<button type="button" class="rcp-button" data-add-item hidden>Add item</button>
</fieldset>`;
};
