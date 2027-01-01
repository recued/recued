import { growthRejections } from './automation-growth.js';
import { CSV_INSPECT_ARGUMENTS, CSV_RECONCILE_ARGUMENTS, CSV_TRANSFORM_ARGUMENTS, CSV_TRANSFORM_ARGUMENT_VARIANTS } from './csv-toolkit-authoring.js';

/** Explicit schemas can establish static constraints; projected defaults remain hints. */
export interface KernelArgumentSchema {
  readonly type?: string;
  readonly description?: string;
  readonly enum?: readonly unknown[];
  readonly default?: unknown;
  readonly properties?: Readonly<Record<string, KernelArgumentSchema>>;
  readonly required?: readonly string[];
  readonly items?: KernelArgumentSchema;
  readonly additionalProperties?: boolean;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
}

/** Only explicit contracts enter validation. Legacy manifest defaults do not. */
export const typedKernelArguments = (op: string, args: Readonly<Record<string, unknown>> = {}): KernelArgumentSchema | undefined => {
  if (op === 'core.work-entity.campaign.review') return {
    type: 'object', additionalProperties: false, required: ['campaign'],
    properties: { campaign: { type: 'string', description: 'Use list, default or a campaign ID from the shared list.' } },
  };
  if (op === 'core.work-entity.campaign.decide') return {
    type: 'object', additionalProperties: false, required: ['campaign', 'revision', 'id', 'decision'],
    properties: {
      campaign: { type: 'string', description: 'Use default or a campaign ID from the shared list.' },
      revision: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER, description: 'The revision returned with the shared review.' },
      id: { type: 'string', description: 'The find ID from that review.' },
      decision: { type: 'string', enum: ['keep', ...Object.keys(growthRejections), 'dismiss'] },
    },
  };
  if (op === 'core.webhook.conversation.track') return {
    type: 'object', additionalProperties: false, required: ['event_ref', 'project'],
    properties: {
      event_ref: { type: 'string', description: 'Use {{context.webhook.event_ref}} from this delivery.' },
      project: { type: 'string', description: 'The GitHub repository that sent the event, as owner/name.' },
    },
  };
  if (op === 'core.storage.csv.inspect') return CSV_INSPECT_ARGUMENTS;
  if (op !== 'core.storage.csv.transform') return;
  const operation = Object.hasOwn(args, 'operation') ? args.operation : undefined;
  if (operation === 'reconcile') return CSV_RECONCILE_ARGUMENTS;
  const variant = typeof operation === 'string' && Object.hasOwn(CSV_TRANSFORM_ARGUMENT_VARIANTS, operation)
    ? CSV_TRANSFORM_ARGUMENT_VARIANTS[operation as keyof typeof CSV_TRANSFORM_ARGUMENT_VARIANTS] : undefined;
  // Until a variant is known, its other argument names cannot be checked.
  return variant ? { ...CSV_TRANSFORM_ARGUMENTS, properties: { ...CSV_TRANSFORM_ARGUMENTS.properties, ...variant.properties },
    required: [...CSV_TRANSFORM_ARGUMENTS.required, ...variant.required] }
    : { ...CSV_TRANSFORM_ARGUMENTS, required: ['operation'], additionalProperties: true };
};
