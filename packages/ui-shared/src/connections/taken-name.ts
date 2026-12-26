/** A connection is known by its kind and name. Saving a new one under a name that
 *  is taken puts it in the other one's place: the settings and sign-in saved there
 *  are gone, and everything that used them runs with the new ones. So the form
 *  starts with a free name, and asks before it saves under a taken one. */

import type { ConnectionKind, ConnectionView } from '@recued/contracts';

import type { ConnectionFormValues, ConnectionSchema } from '../connection-schemas/index.js';
import { button } from '../primitives/button.js';
import { e } from '../template.js';

/** The most characters `CONNECTION_NAME_REGEX` lets a name have. */
const NAME_LENGTH = 48;

/** What the form asks before it saves a new connection under a taken name. */
export interface ConnectionsTakenNameState {
  /** The connection that has the name. */
  existing: ConnectionView;
  /** What the form connects, in its own words: "Slack". */
  service: string;
  /** The name that keeps both. Absent where the form sets the name itself (Slack,
   *  Telegram), so a second connection can have no other. */
  freeName?: string;
  /** False for a sign-in through a broker, which the server never puts in another
   *  connection's place. */
  canReplace: boolean;
}

/** `wanted`, or `wanted-2`, `wanted-3` and so on when a connection of this kind has it. */
export const freeConnectionName = (
  connections: readonly ConnectionView[],
  kind: ConnectionKind,
  wanted: string,
): string => {
  const taken = new Set(connections.filter((row) => row.kind === kind).map((row) => row.name));
  let name = wanted;
  for (let n = 2; taken.has(name); n += 1) {
    const suffix = `-${n}`;
    name = `${wanted.slice(0, NAME_LENGTH - suffix.length)}${suffix}`;
  }
  return name;
};

/** The label of a connection saved as `name` because `wanted` was taken: "Tavily 2" for `tavily-2`. */
const numberedLabel = (label: string, wanted: string, name: string): string =>
  `${label}${name.slice(wanted.length).replace('-', ' ')}`;

/** The values a form starts with. A name among them is made free, and the label gets its number. */
export const startingWithAFreeName = (
  values: ConnectionFormValues,
  kind: ConnectionKind,
  connections: readonly ConnectionView[],
): ConnectionFormValues => {
  const { name: wanted, display_name: label } = values;
  if (!wanted) return values;
  const name = freeConnectionName(connections, kind, wanted);
  return { ...values, name, ...(label ? { display_name: numberedLabel(label, wanted, name) } : {}) };
};

/** What to ask before `values` are saved as a new connection, or `null` when its name is free. */
export const takenConnectionName = (
  schema: ConnectionSchema,
  values: ConnectionFormValues,
  connections: readonly ConnectionView[],
): ConnectionsTakenNameState | null => {
  const name = values.name?.trim();
  const existing = connections.find((row) => row.kind === schema.kind && row.name === name);
  if (existing === undefined) return null;
  const setByTheForm = schema.fields.some((field) => field.key === 'name' && field.hidden === true);
  return {
    existing,
    service: schema.label,
    ...(setByTheForm ? {} : { freeName: freeConnectionName(connections, schema.kind, existing.name) }),
    canReplace: values['auth.type'] !== 'managed_oauth',
  };
};

/** The form's values under the free name. A label that would be on both gets the name's number too. */
export const valuesThatKeepBoth = (
  values: ConnectionFormValues,
  { existing, freeName = existing.name }: ConnectionsTakenNameState,
): ConnectionFormValues => ({
  ...values,
  name: freeName,
  ...(values.display_name?.trim() === existing.display_name
    ? { display_name: numberedLabel(existing.display_name, existing.name, freeName) } : {}),
});

/** `address` is what the list shows for the connection that has the name. */
export const renderTakenConnectionName = (
  { existing, service, freeName, canReplace }: ConnectionsTakenNameState,
  address: string,
): string => {
  const which = `${e(existing.display_name || existing.name)}${address ? ` (${e(address)})` : ''}`;
  const replacing = 'deletes the settings and sign-in saved there. Everything that uses it then runs with the new one.';
  const [title, body] = freeName === undefined
    ? [`Replace your ${e(service)} connection?`, `
          <p class="connections-delete-body">You already have ${which}. Recued keeps one ${e(service)} connection.</p>
          <p class="connections-delete-body">Replacing it ${replacing}</p>`]
    : [`You already have a connection named “${e(existing.name)}”`, `
          <p class="connections-delete-body">It is ${which}.</p>
          <div class="connections-delete-effects">
            <ul class="connections-delete-effects-list">
              <li><strong>Keep both</strong> saves the new one as “${e(freeName)}”.</li>
              ${canReplace ? `<li><strong>Replace it</strong> ${replacing}</li>` : ''}
            </ul>
          </div>
          ${canReplace ? '' : `<p class="connections-delete-body">A sign-in through Nango cannot replace it.
            To change how it signs in, open it and choose Manage authentication.</p>`}`];
  return `
    <div class="connections-delete-backdrop">
      <div class="connections-delete-confirm" role="alertdialog" aria-modal="true" data-connections-taken-name
           aria-labelledby="connections-taken-name-title" aria-describedby="connections-taken-name-body">
        <h3 class="connections-delete-title" id="connections-taken-name-title">${title}</h3>
        <div id="connections-taken-name-body">${body}</div>
        <div class="connections-delete-actions">
          ${button({ label: 'Go back', size: 'sm', action: 'connections-taken-name-back' })}
          ${canReplace ? button({ label: 'Replace it', size: 'sm', variant: 'danger', action: 'connections-taken-name-replace' }) : ''}
          ${freeName === undefined ? ''
            : button({ label: 'Keep both', size: 'sm', variant: 'primary', action: 'connections-taken-name-keep' })}
        </div>
      </div>
    </div>
  `;
};
