import { pursuitSettingsForModel } from '../pursuit-model.js';
import { PURSUIT_CLASS_ID, BODY_GOAL_SETTING, BODY_RANGES_SETTING, readBodyGoal, readBodyRanges, WORK_ENTITY_EXTENSION_SCALAR_MAX_CHARS, type Asset,
  type BodyGoal, type BodyGoalProgress, type SituationAssetDetails } from '@recued/contracts';
import { assetTypeAttributeNames } from './asset-types.js';
import { situationGoalDetails } from './body-goals.js';
import { readingWords } from './values-on-request.js';

/** One asset's details as JSON, at most, before `left_out`. In the chat lookup's
 * 6,000 bytes they give way before their item does (`prefetch.ts`). */
export const SITUATION_ASSET_DETAILS_MAX_BYTES = 900;
/** One text value, in characters; a longer one says how many it lost. */
export const SITUATION_ASSET_TEXT_MAX = 200;
/** 2026-12-24 (D-342 §39 amended a fourth time) — and an attribute's in full (`textInFull`): as long as one may be. */
export const SITUATION_ASSET_TEXT_IN_FULL_MAX = WORK_ENTITY_EXTENSION_SCALAR_MAX_CHARS;
const LEFT_OUT_NAMES = 5;
const NAME_MAX = 64;

const size = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');
const shortened = (value: string, max = SITUATION_ASSET_TEXT_MAX): string => {
  const characters = [...value];
  return characters.length <= max ? value
    : `${characters.slice(0, max).join('')}… (${characters.length - max} more characters)`;
};

/** What a model reads of an asset beside its clocks. Settings and attributes are
 * what the owner typed, and are shown as typed. A removed attribute (stored as
 * null) is not shown; a null date or reading is, since the asset says it is
 * unknown, and so is an unset attribute its type names (a pursuit's Where I am,
 * D-342): a model that changes it reads its name here. */
export const situationAssetDetails = (
  asset: Pick<Asset, 'class_id' | 'status' | 'dates' | 'readings' | 'settings' | 'attributes'>,
  /** D-339 slice 15 — a body goal's progress, worked out from its Body. Without it, the goal shows what
   *  it keeps: its reading, its target and where it started. */
  goalProgress?: (goal: BodyGoal) => BodyGoalProgress | undefined,
  /** 2026-12-24 (D-342 §39 amended a fourth time) — a text attribute the block keeps is shown in full, its extra length
   *  not counted in the block: a pursuit asked for a step, whose Where I am says at its end what is still to do, or what
   *  is not to be done yet. */
  textInFull = false,
): SituationAssetDetails => {
  const details: SituationAssetDetails = { ...(asset.class_id ? { class_id: asset.class_id } : {}), status: asset.status };
  const left: string[] = [];
  const leave = (group: string, name: string) => left.push(`${group}.${name.length > NAME_MAX ? `${name.slice(0, NAME_MAX)}…` : name}`);
  // Each field is kept only if the whole block still fits; one that does not is
  // named instead, and a smaller one after it may still fit.
  const fits = (undo: () => void, group: string, name: string): void => {
    if (size(details) <= SITUATION_ASSET_DETAILS_MAX_BYTES) return;
    undo(); leave(group, name);
  };
  const put = (group: 'dates' | 'readings' | 'settings' | 'attributes', name: string, value: unknown): void => {
    const map = (details[group] ??= {}) as Record<string, unknown>;
    map[name] = value;
    fits(() => { delete map[name]; if (!Object.keys(map).length) delete details[group]; }, group, name);
  };
  // D-339 slice 15 (D-342 §17) — a pursuit's body goal, first: it is what the pursuit is for. Kept in its
  // settings as a structure, which the loop below would only name as left out.
  const goal = readBodyGoal(asset.settings);
  if (goal) details.goal = situationGoalDetails(goal, goalProgress?.(goal));
  // D-339 slice 16 — a Body's own ranges, as the owner set them, each on its reading.
  const ranges = Object.entries(readBodyRanges(asset.settings));
  if (ranges.length) details.ranges = ranges.map(([reading, range]) => ({ reading: readingWords(reading), ...range }));
  for (const [name, value] of Object.entries(asset.dates ?? {})) put('dates', name, value);
  for (const [name, reading] of Object.entries(asset.readings ?? {})) {
    put('readings', name, reading ? { value: reading.value, unit: reading.unit, as_of: reading.as_of } : null);
  }
  const settings = asset.class_id === PURSUIT_CLASS_ID ? pursuitSettingsForModel(asset.settings) : asset.settings;
  for (const group of ['settings', 'attributes'] as const) {
    for (const [name, raw] of Object.entries((group === 'settings' ? settings : asset.attributes) ?? {})) {
      if (raw === null || raw === undefined || goal && group === 'settings' && name === BODY_GOAL_SETTING
        || ranges.length && group === 'settings' && name === BODY_RANGES_SETTING) continue;
      if (typeof raw === 'string') put(group, name, shortened(raw));
      else if (typeof raw === 'boolean' || (typeof raw === 'number' && Number.isFinite(raw))) put(group, name, raw);
      else leave(group, name);
    }
  }
  for (const name of assetTypeAttributeNames(asset.class_id)) if (asset.attributes?.[name] == null) put('attributes', name, null);
  if (textInFull) {
    for (const [name, raw] of Object.entries(asset.attributes ?? {})) {
      if (typeof raw === 'string' && details.attributes?.[name] !== undefined) {
        details.attributes[name] = shortened(raw, SITUATION_ASSET_TEXT_IN_FULL_MAX);
      }
    }
  }
  if (left.length) details.left_out = left.length > LEFT_OUT_NAMES ? [...left.slice(0, LEFT_OUT_NAMES), `+${left.length - LEFT_OUT_NAMES} more`] : left;
  return details;
};
