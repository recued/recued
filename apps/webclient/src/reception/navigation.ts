/** Typed hierarchy for Reception sections and the nested Endpoints workspace. */

import {
  CUSTOMER_FOLLOWUP_QUEUES,
  isReceptionEndpointKind,
  type CustomerFollowupQueue,
  type ReceptionEndpointKind,
} from '@recued/contracts';
import {
  hierarchicalAddress,
  hierarchicalLevel,
  type HierarchicalAddress,
} from '../shell/hierarchical-navigation.js';
import type { ShellRoute } from '../shell/route.js';
import {
  resolveReceptionSection,
  type ReceptionSection,
} from './sections.js';

export const CUSTOMER_JOB_TABS = ['overview','activity','billing','followups','closeout'] as const;
export type CustomerJobTab = (typeof CUSTOMER_JOB_TABS)[number];

export type ReceptionAddress =
  | { readonly kind: 'section'; readonly section: ReceptionSection }
  | { readonly kind: 'customer-followups'; readonly queue: CustomerFollowupQueue }
  | { readonly kind: 'customer-job';readonly jobId: string;readonly tab: CustomerJobTab }
  | { readonly kind: 'customer-account-work'; readonly accountId: string }
  | { readonly kind: 'intake-reply'; readonly submissionId: string }
  | { readonly kind: 'intake-reply-settings'; readonly endpointId: string }
  | { readonly kind: 'poll'; readonly pollId: string }
  | { readonly kind: 'session-signup'; readonly signupId: string }
  | { readonly kind: 'signoff';readonly signoffId: string }
  | { readonly kind: 'inbox-target';readonly targetId: string }
  | { readonly kind: 'endpoint-detail'; readonly endpointId: string }
  | {
      readonly kind: 'endpoint-authoring';
      readonly mode: 'new' | 'edit';
      readonly endpointKind: Exclude<ReceptionEndpointKind, 'status_link'>;
    }
  | { readonly kind: 'endpoint-setup' }
  | { readonly kind: 'endpoint-pair'; readonly endpointId: string };

const receptionSectionLevel = (section: ReceptionSection) =>
  hierarchicalLevel(`reception-section:${section}`, section);

export const receptionSectionAddress = (
  section: ReceptionSection,
): HierarchicalAddress => hierarchicalAddress(
  'reception',
  receptionSectionLevel(section),
);

export const receptionCustomerJobAddress = (jobId: string,tab: CustomerJobTab = 'overview'): HierarchicalAddress =>
  hierarchicalAddress('reception',receptionSectionLevel('jobs'),
    hierarchicalLevel(`customer-job:${jobId}`,jobId),hierarchicalLevel(`customer-job-tab:${tab}`,tab));
export const receptionCustomerAccountWorkAddress = (accountId: string): HierarchicalAddress =>
  hierarchicalAddress('reception',receptionSectionLevel('accounts'),
    hierarchicalLevel(`customer-account:${accountId}`,accountId),hierarchicalLevel('customer-account-work','work'));
const receptionPollLocation = (pollId: string): HierarchicalAddress =>
  hierarchicalAddress('reception', receptionSectionLevel('polls'), hierarchicalLevel(`poll:${pollId}`, pollId));
export const receptionPollAddress = (pollId?: string): string =>
  pollId ? receptionPollLocation(pollId).hash : receptionSectionAddress('polls').hash;
const sessionSignupLocation = (signupId: string): HierarchicalAddress =>
  hierarchicalAddress('reception', receptionSectionLevel('sessions'), hierarchicalLevel(`session-signup:${signupId}`, signupId));
export const receptionSessionSignupAddress = (signupId?: string): string =>
  signupId ? sessionSignupLocation(signupId).hash : receptionSectionAddress('sessions').hash;
export const receptionSignoffAddress = (signoffId: string): string =>
  hierarchicalAddress('reception',receptionSectionLevel('signoffs'),hierarchicalLevel(`signoff:${signoffId}`,signoffId)).hash;
export const receptionInboxTargetAddress = (targetId: string): string =>
  hierarchicalAddress('reception',receptionSectionLevel('inbox'),hierarchicalLevel(`target:${targetId}`,targetId)).hash;

export const receptionEndpointDetailAddress = (
  endpointId: string,
): HierarchicalAddress => hierarchicalAddress(
  'reception',
  receptionSectionLevel('endpoints'),
  hierarchicalLevel(`reception-endpoint:${endpointId}`, endpointId),
);

export const receptionEndpointAuthoringAddress = (
  mode: 'new' | 'edit',
  endpointKind: Exclude<ReceptionEndpointKind, 'status_link'>,
): HierarchicalAddress => hierarchicalAddress(
  'reception',
  receptionSectionLevel('endpoints'),
  hierarchicalLevel(`reception-authoring:${mode}`, mode),
  hierarchicalLevel(`reception-endpoint-kind:${endpointKind}`, endpointKind),
);

export const receptionEndpointSetupAddress = (): HierarchicalAddress =>
  hierarchicalAddress(
    'reception',
    receptionSectionLevel('endpoints'),
    hierarchicalLevel('reception-flow:setup', 'setup'),
  );

export const receptionEndpointPairAddress = (
  endpointId: string,
): HierarchicalAddress => hierarchicalAddress(
  'reception',
  receptionSectionLevel('endpoints'),
  hierarchicalLevel('reception-flow:pair', 'pair'),
  hierarchicalLevel(`reception-endpoint:${endpointId}`, endpointId),
);

export const receptionHierarchicalAddress = (
  address: ReceptionAddress,
): HierarchicalAddress => {
  if (address.kind === 'intake-reply') {
    return hierarchicalAddress('reception', receptionSectionLevel('replies'),
      hierarchicalLevel(`intake-reply:${address.submissionId}`, address.submissionId));
  }
  if (address.kind === 'intake-reply-settings') {
    return hierarchicalAddress('reception', receptionSectionLevel('replies'),
      hierarchicalLevel('intake-reply-settings', 'settings'),
      hierarchicalLevel(`reception-endpoint:${address.endpointId}`, address.endpointId));
  }
  if (address.kind === 'customer-followups') return hierarchicalAddress('reception', receptionSectionLevel('followups'),
    hierarchicalLevel(`customer-followups:${address.queue}`, address.queue));
  if (address.kind === 'poll') return receptionPollLocation(address.pollId);
  if (address.kind === 'session-signup') return sessionSignupLocation(address.signupId);
  if (address.kind === 'customer-job') return receptionCustomerJobAddress(address.jobId,address.tab);
  if (address.kind === 'customer-account-work') return receptionCustomerAccountWorkAddress(address.accountId);
  if (address.kind === 'signoff' || address.kind === 'inbox-target') return hierarchicalAddress('reception',
    receptionSectionLevel(address.kind === 'signoff' ? 'signoffs' : 'inbox'),
    hierarchicalLevel('selected',address.kind === 'signoff' ? address.signoffId : address.targetId));
  if (address.kind === 'endpoint-detail') {
    return receptionEndpointDetailAddress(address.endpointId);
  }
  if (address.kind === 'endpoint-authoring') {
    return receptionEndpointAuthoringAddress(
      address.mode,
      address.endpointKind,
    );
  }
  if (address.kind === 'endpoint-setup') return receptionEndpointSetupAddress();
  if (address.kind === 'endpoint-pair') {
    return receptionEndpointPairAddress(address.endpointId);
  }
  return receptionSectionAddress(address.section);
};

export const parseReceptionAddress = (
  route: ShellRoute,
): ReceptionAddress | null => {
  if (route.surface !== 'reception') return null;
  const section = resolveReceptionSection(route.segments[0]);
  const selected = route.segments[1];
  if (section === 'jobs' && selected) return { kind: 'customer-job',jobId: selected,
    tab: CUSTOMER_JOB_TABS.includes(route.segments[2] as CustomerJobTab) ? route.segments[2] as CustomerJobTab : 'overview' };
  if (section === 'accounts' && selected && route.segments[2] === 'work') return { kind: 'customer-account-work',accountId: selected };
  if (section === 'replies' && selected) {
    const endpointId = route.segments[2];
    if (selected === 'settings') return endpointId
      ? { kind: 'intake-reply-settings', endpointId } : { kind: 'section', section };
    return { kind: 'intake-reply', submissionId: selected };
  }
  // `customerFollowupsPlace`: a due follow-up's notice opens its own queue.
  const queue = section === 'followups' ? CUSTOMER_FOLLOWUP_QUEUES.find(id => id === selected) : undefined;
  if (queue !== undefined) return { kind: 'customer-followups', queue };
  if (section === 'polls' && selected) return { kind: 'poll', pollId: selected };
  if (section === 'sessions' && selected) return { kind: 'session-signup', signupId: selected };
  if (section === 'signoffs' && selected) return { kind: 'signoff',signoffId: selected };
  if (section === 'inbox' && selected) return { kind: 'inbox-target',targetId: selected };
  if (section !== 'endpoints') return { kind: 'section', section };
  const subview = route.segments[1];
  const value = route.segments[2];
  if (subview === undefined) return { kind: 'section', section: 'endpoints' };
  if (subview === 'setup') return { kind: 'endpoint-setup' };
  if (subview === 'pair' && typeof value === 'string' && value.length > 0) {
    return { kind: 'endpoint-pair', endpointId: value };
  }
  if (
    (subview === 'new' || subview === 'edit')
    && isReceptionEndpointKind(value)
    && value !== 'status_link'
    && (subview === 'new' || value === 'reception_page')
  ) {
    return {
      kind: 'endpoint-authoring',
      mode: subview,
      endpointKind: value,
    };
  }
  if (subview === 'new' || subview === 'edit' || subview === 'pair') {
    return { kind: 'section', section: 'endpoints' };
  }
  return { kind: 'endpoint-detail', endpointId: subview };
};

export const receptionAddressSelection = (
  address: ReceptionAddress,
): {
  readonly section: ReceptionSection;
  readonly subview: string | null;
  readonly value: string | null;
} => {
  if (address.kind === 'customer-job') return { section: 'jobs',subview: address.jobId,value: address.tab };
  if (address.kind === 'customer-account-work') return { section: 'accounts',subview: address.accountId,value: 'work' };
  if (address.kind === 'intake-reply') return { section: 'replies', subview: address.submissionId, value: null };
  if (address.kind === 'intake-reply-settings') return { section: 'replies', subview: 'settings', value: address.endpointId };
  if (address.kind === 'customer-followups') return { section: 'followups', subview: address.queue, value: null };
  if (address.kind === 'poll') return { section: 'polls', subview: address.pollId, value: null };
  if (address.kind === 'session-signup') return { section: 'sessions', subview: address.signupId, value: null };
  if (address.kind === 'signoff') return { section: 'signoffs',subview: address.signoffId,value: null };
  if (address.kind === 'inbox-target') return { section: 'inbox',subview: address.targetId,value: null };
  if (address.kind === 'section') {
    return { section: address.section, subview: null, value: null };
  }
  if (address.kind === 'endpoint-detail') {
    return { section: 'endpoints', subview: address.endpointId, value: null };
  }
  if (address.kind === 'endpoint-authoring') {
    return {
      section: 'endpoints',
      subview: address.mode,
      value: address.endpointKind,
    };
  }
  if (address.kind === 'endpoint-pair') {
    return {
      section: 'endpoints',
      subview: 'pair',
      value: address.endpointId,
    };
  }
  return { section: 'endpoints', subview: 'setup', value: null };
};
