import {
  BOOKING_APP_NAMES, EMAIL_AUTOMATION_RECIPE_ID,
  emailAutomationForInbox, isAiAutomationInbox, newDishAiAutomation, recipeAiAutomationWorks,
  type AiAutomationBookingTypes, type AiAutomationKnowledgeRead, type BookingFreeTimeReader,
  type DishAiAutomation, type MemoryGetResponse, type ServerRecipeListEntry,
} from '@recued/contracts';
import { type MailboxChoice } from '@recued/ui-shared';
import { isInstalledRecipeEntry } from '../recipes/running-as.js';
import { serializeShellRoute } from '../shell/route.js';
import { NEWER_SERVER_COPY } from '../shell/rpc-error-copy.js';
import type { AiAutomationModelChoice } from './ai-automation-line.js';
import type { DishesCreateCaller, DishesListCaller } from './bootstrap-automation-route.js';
import { type EmailJob } from './email-automation-examples.js';

export interface EmailSetupOptions {
  root: HTMLElement;
  job: EmailJob;
  mailbox: string | undefined;
  recipes: () => Promise<{ recipes: ServerRecipeListEntry[] }>;
  dishes: DishesListCaller;
  mailboxes: () => Promise<readonly MailboxChoice[]>;
  models: () => Promise<readonly AiAutomationModelChoice[]>;
  notes: () => Promise<AiAutomationKnowledgeRead>;
  readNote: (id: string) => Promise<MemoryGetResponse>;
  syncJob?: (job: EmailJob) => void;
  saveNote: (title: string, body: string, requestId?: string) => Promise<{ memory_id: string }>;
  types: (app: BookingFreeTimeReader) => Promise<AiAutomationBookingTypes>;
  create: DishesCreateCaller;
  navigate: (hash: string) => void;
}

export const dishPage = (id: string): string => serializeShellRoute('automation', 'dishes', id);
export const boxLabel = (box: MailboxChoice): string => box.detail ? `${box.detail} (${box.name})` : box.name;
export const emailSetupChoices = async (opts: EmailSetupOptions, job: EmailJob | 'per_case', app: BookingFreeTimeReader | undefined) => {
  const list = opts.dishes();
  const [{ recipes }, { dishes, automation_limits }, boxes, models, notes, events] = await Promise.all([
    opts.recipes(), list, opts.mailboxes(), opts.models(),
    job === 'booking' ? undefined : opts.notes(),
    (job === 'booking' || job === 'per_case') && app ? opts.types(app) : undefined,
  ]).catch(async error => {
    // A server before 26.12.26 refuses what the setup asks for, and names the field.
    if (!(await list).automation_limits) throw new Error(NEWER_SERVER_COPY);
    throw error;
  });
  const installed = recipes.some(entry => entry.recipe_id === EMAIL_AUTOMATION_RECIPE_ID
    && entry.publisher_id === 'recued-core' && isInstalledRecipeEntry(entry) && recipeAiAutomationWorks(entry.recipe) === 'mail');
  const inboxes = boxes.filter(box => box.collection === 'mail' && box.can_send
    && isAiAutomationInbox({ slug: box.name, receive_incarnation: box.receive_incarnation }));
  return { installed, dishes, inboxes, models, notes: notes?.others ?? [], events,
    canRetry: !!notes?.note_create_request_ids, recentOnly: !!notes?.recent_notes_only, ...(automation_limits && { automation_limits }) };
};
export type Choices = Awaited<ReturnType<typeof emailSetupChoices>>;

export interface Selection { box: string; incarnation: string; model: string; note: string; event: string; app?: BookingFreeTimeReader }
export const existing = (data: Choices, box: MailboxChoice) => box.receive_incarnation
  ? emailAutomationForInbox(data.dishes, { slug: box.name, receive_incarnation: box.receive_incarnation })
  : undefined;

export const resolve = (job: EmailJob, selection: Selection, data: Choices) => {
  const box = data.inboxes.find(row => row.name === selection.box);
  const model = data.models.find(row => row.id === selection.model);
  if (!data.installed || !box?.receive_incarnation || box.receive_incarnation !== selection.incarnation || !model || existing(data, box)) return;
  const note = data.notes.find(row => row.memory_id === selection.note);
  const types = availableTypes(data, selection);
  const event = types.find(row => row.id === selection.event);
  const source = job === 'booking'
    ? event && selection.app && { booking: { app: selection.app, event_type: event.id } }
    : note && { knowledge: { memory_ids: [note.memory_id] } };
  if (!source) return;
  const settings: DishAiAutomation = {
    ...newDishAiAutomation(), model_source_id: model.id, playbook: job,
    inbox: { slug: box.name, receive_incarnation: box.receive_incarnation }, ...source,
  };
  return { settings, box: boxLabel(box), model: model.label, goesTo: model.goesTo,
    source: event && selection.app ? `${BOOKING_APP_NAMES[selection.app]} · ${event.name}` : note!.title };
};

export type Plan = NonNullable<ReturnType<typeof resolve>> & { note: string };
export interface NoteAttempt {
  summary: string;
  body: string;
  requestId?: string;
}
export interface Guide {
  job: EmailJob;
  editing: boolean;
  scenario: number;
  sample: number;
  selected: Selection;
  data?: Choices;
  preview?: { id: string; text: string };
  reviewed?: Plan;
  // Only a request that reached the creation call can enter this state.
  checkingStart?: Plan;
  writing?: { title: string; body: string };
  pending?: NoteAttempt;
  inspected?: boolean;
  candidate?: { id: string; text: string };
  receipt?: { id: string; title: string };
  error: string;
  message: string;
}

export const availableTypes = (data: Choices, selected: Selection) =>
  data.events && 'types' in data.events && data.events.app === selected.app ? data.events.types : [];

export const noteChoices = (data: Choices): [string,string][] => {
  const totals = new Map<string,number>(), seen = new Map<string,number>();
  for (const { title } of data.notes) totals.set(title,(totals.get(title) ?? 0) + 1);
  return data.notes.map(({ memory_id, title }) => {
    const order = (seen.get(title) ?? 0) + 1;
    seen.set(title,order);
    return [memory_id, totals.get(title) === 1 ? title : `${title} · Copy ${order}`];
  });
};

export const missingChoices = ({ selected, job, preview }: Guide, data: Choices) => {
  const issues: { field: string; text: string }[] = [];
  const add = (field: string, text: string) => issues.push({ field, text });
  const box = data.inboxes.find(row => row.name === selected.box && row.receive_incarnation === selected.incarnation);
  if (!data.installed) add('install','Install Reply Desk');
  if (!box) add(data.inboxes.length ? 'box' : 'connect','Choose an inbox');
  else if (existing(data,box)) add('box','Choose a different inbox');
  if (!data.models.some(row => row.id === selected.model)) add(data.models.length ? 'model' : 'models','Choose a model');
  if (job === 'booking') {
    if (!selected.app) add('app','Choose a booking app');
    else if (!availableTypes(data,selected).some(row => row.id === selected.event))
      add(availableTypes(data,selected).length ? 'event' : 'app','Choose an appointment type');
  } else if (!data.notes.some(row => row.memory_id === selected.note)) {
    add(data.notes.length ? 'note' : 'write',data.notes.length ? 'Choose a shared note' : 'Write a shared note');
  } else if (preview?.id !== selected.note) add('preview','Check the shared note');
  return issues;
};
