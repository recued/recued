import { ENRICHMENT_REGISTRY, humanizeAskField } from '@recued/contracts';

/** Use the name in the catalogue everywhere the owner sees a job. Its key still identifies every control. */
export const jobName = (topic: string): string =>
  ENRICHMENT_REGISTRY[topic as keyof typeof ENRICHMENT_REGISTRY]?.name ?? humanizeAskField(topic);
