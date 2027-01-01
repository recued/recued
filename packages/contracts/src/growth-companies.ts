/** D-440. Filters and previews are private. All dates are Unix milliseconds. */
export interface GrowthCompanyFilters {
  industry?:string;
  location?:string;
  minEmployees?:number;
  maxEmployees?:number;
  technology?:string;
  /** A similar-company search omits this domain and its subdomains. */
  excludeDomain?:string;
}
export type GrowthCompanyField = 'identity'|'industry'|'location'|'employees'|'technology'|'signal';
export interface GrowthCompanyEvidence {
  field:GrowthCompanyField;
  value:string;
  url:string;
  /** The owner can tell the listing from a feed even when both link to the same site. */
  origin?:'directory'|'feed';
  observed:number;
  published?:number;
}
export interface GrowthCompany {
  id:string;
  name:string;
  domain:string;
  industry?:string;
  location?:string;
  employees?:number;
  technology?:string;
  fit:'match'|'unknown'|'mismatch';
  reasons:string[];
  evidence:GrowthCompanyEvidence[];
  checkedFeed?:{at:number;items:number};
  decision?:'keep'|'dismiss';
}
export interface GrowthCompanyPreview {
  filters:GrowthCompanyFilters;
  provider:string;
  queries:string[];
  warnings:string[];
  unavailable?:string;
}
export interface GrowthCompanySearch {
  filters:GrowthCompanyFilters;
  companies:GrowthCompany[];
  warnings:string[];
  provider:string;
  at:number;
}
export interface GrowthCompaniesView {
  saved?:GrowthCompanySearch;
  preview?:GrowthCompanyPreview;
  sample?:GrowthCompanySearch;
  /** Only the server can issue a preview or sample. One use and short lived. */
  token?:string;
}
export type GrowthCompanyChange =
  | {kind:'preview';filters:GrowthCompanyFilters}
  | {kind:'search';token:string} | {kind:'save';token:string}
  | {kind:'verify';token:string;id:string;feed:string}
  | {kind:'clear'}
  | {kind:'keep'|'dismiss'|'reset';id:string};

/** D-440. The app receives only these public facts and their review status.
 * Search inputs, the seed, the provider account and owner notes stay private. */
export interface GrowthSharedCompany {
  id:string;
  name:string;
  domain:string;
  /** Facts cited by evidence. Missing, conflicting or unrequested facts can be absent. */
  industry?:string;
  location?:string;
  employees?:number;
  technology?:string;
  fit:GrowthCompany['fit'];
  reasons:string[];
  evidence:GrowthCompanyEvidence[];
  decision?:'keep'|'dismiss';
}
type Campaign=import('./automation-growth.js').GrowthDeskCampaign;
export type GrowthCompanyReview = {campaigns:Campaign[]} |
  {campaign:string;name:string;access:Campaign['access'];revision:number;at:number;companies:GrowthSharedCompany[]};
