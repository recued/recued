/** D-436. The owner chooses what a quotation illustrates. It is never a model verdict. */
export const researchLabels = {
  problem: 'Problem', workaround: 'Workaround', objection: 'Objection',
} as const;
export const researchLimit = 30;
export const quoteLimit = 180;

interface Reading {
  category: keyof typeof researchLabels;
  note?: string;
}
export interface GrowthQuotation extends Reading {
  id: string;
  title: string;
  url: string;
  quote: string;
  found: number;
}
export type GrowthResearchData = GrowthQuotation[];
export type GrowthResearchView = GrowthQuotation[];
export type GrowthResearchChange =
  | ({ kind: 'save' | 'correct'; id: string; quote: string } & Reading)
  | { kind: 'remove'; id: string };
