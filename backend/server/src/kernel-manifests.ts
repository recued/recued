// AUTO-INLINED kernel ingredient manifests — kernel/community separation.
//
// The kernel ingredients (author=recued kernel substrate + the core-* anti-shadow
// capabilities), moved OUT of community/ingredients so the kernel substrate (a) ships in the server
// bundle — community/ is NOT copied into the production runtime image — and (b) can never leak into
// the marketplace ingredient listing. This file is now the source of truth; edit a manifest here.
import type { IngredientManifest } from '@recued/contracts';

const MANIFESTS = [
  {
    slug: 'campaign-review', name: 'Read a shared audience review', mcp_exposed: false,
    description: 'Through the Marketing Desk recipe, list campaigns shared with this key or read the saved public finds in one campaign.',
    author: 'recued', kind: 'storage', version: 1, category: 'data', risk_tier: 'read',
    tags: ['kernel', 'marketing', 'review'], input: { campaign: null },
    output: { campaigns: 'campaigns', campaign: 'campaign', name: 'name', access: 'access', revision: 'revision', finds: 'finds' },
  },
  {
    slug: 'campaign-decide', name: 'Keep or dismiss a campaign find', mcp_exposed: false,
    description: 'Through the Marketing Desk recipe, keep one public find or dismiss it with a reason at the reviewed campaign revision. Nothing is sent or posted.',
    author: 'recued', kind: 'storage', version: 1, category: 'action', risk_tier: 'write',
    tags: ['kernel', 'marketing', 'decision'], input: { campaign: null, revision: null, id: null, decision: null },
    output: { accepted: 'accepted', revision: 'revision' },
  },
  {
    slug: 'kitchen-draft-list', name: 'List Kitchen drafts', mcp_exposed: true,
    description: 'List imported Kitchen drafts belonging to this authenticated connection. Returns bounded metadata, not source or another connection\'s drafts. Grant core.kitchen.draft.get separately to read source.',
    author: 'recued', kind: 'storage' as const, version: 1, category: 'data' as const,
    risk_tier: 'read' as const, tags: ['kernel', 'kitchen', 'draft'], input: {}, output: { drafts: 'drafts' },
  },
  {
    slug: 'kitchen-draft-get', name: 'Read Kitchen draft source', mcp_exposed: true,
    description: 'Read exact recipe or pack source and current revision from an imported Kitchen draft belonging to this authenticated connection. Other connections\' drafts are unavailable. Does not install or run source.',
    author: 'recued', kind: 'storage' as const, version: 1, category: 'data' as const,
    risk_tier: 'read' as const, tags: ['kernel', 'kitchen', 'draft'], input: { draft_id: null },
    output: { draft_id: 'draft_id', kind: 'kind', title: 'title', source: 'source', source_hash: 'source_hash',
      revision: 'revision', validation: 'validation', created_at: 'created_at', updated_at: 'updated_at' },
  },
  {
    slug: 'kitchen-draft-update', name: 'Update Kitchen draft source', mcp_exposed: true,
    description: 'Save exact source to an imported Kitchen draft belonging to this authenticated connection. Requires expected_revision from the last read; conflicts never overwrite newer edits. Incomplete source is retained with canonical diagnostics. Updates remain drafts and never install, publish or run source.',
    author: 'recued', kind: 'storage' as const, version: 1, category: 'action' as const,
    risk_tier: 'write' as const, tags: ['kernel', 'kitchen', 'draft'], input: { draft_id: null, expected_revision: null, source: null },
    output: { draft_id: 'draft_id', kind: 'kind', title: 'title', source_hash: 'source_hash', installed: 'installed',
      revision: 'revision', validation: 'validation', created_at: 'created_at', updated_at: 'updated_at' },
  },
  {
    slug: 'kitchen-draft-import', name: 'Import source into Kitchen', mcp_exposed: true,
    description: 'Import exact recipe or pack JSON source into an editable Kitchen draft for owner review. Send source text, including unsaved edits, rather than a path or URL. Incomplete source is retained with validation diagnostics. Reuse request_id only to retry identical input. Returns a Kitchen path relative to this Recued server. This operation never installs, publishes, runs the imported source, resolves remote dependencies or changes permissions.',
    author: 'recued', kind: 'storage' as const, version: 1, category: 'action' as const,
    risk_tier: 'write' as const, tags: ['kernel', 'kitchen', 'recipe', 'pack', 'draft', 'import'],
    input: { kind: null, source: null, request_id: null, title: 'Imported source' },
    output: { draft_id: 'draft_id', kind: 'kind', title: 'title', source_hash: 'source_hash',
      revision: 'revision', validation: 'validation', replayed: 'replayed', kitchen_path: 'kitchen_path', installed: 'installed',
      created_at: 'created_at', updated_at: 'updated_at' },
  },
  // D-402 slice A5 — an AI app's draft request: Recued compiles the recipe from its own record of
  // the job; the app sends no source, and the draft is Recued's, beyond the app's reach.
  {
    slug: 'kitchen-draft-from-job', name: 'Make a recipe from a job', mcp_exposed: true,
    description: 'Make a recipe draft of a job you recorded with recued_startJob, once you have ended it with recued_endJob and draft. Recued makes the recipe from what it recorded in the job, never from source you send, and keeps it in the owner\'s Kitchen for them to check and save; you cannot read or change it afterwards. The owner is asked once. It never installs, runs or publishes the recipe. Returns the draft\'s Kitchen path, relative to this Recued server, and the notes the owner will see.',
    author: 'recued', kind: 'storage' as const, version: 1, category: 'action' as const,
    risk_tier: 'write' as const, tags: ['kernel', 'kitchen', 'recipe', 'draft', 'job'],
    input: { job_id: null },
    output: { draft_id: 'draft_id', title: 'title', kitchen_path: 'kitchen_path', notes: 'notes', installed: 'installed' },
  },
  { slug: 'customer-account-payment-correct',name: 'Correct a customer account payment',mcp_exposed: false,
    description: 'After fresh owner review, correct or void the original allocations of one recorded account payment. Apply every invoice change and correction history atomically. Keep original payment identity and reject stale ledgers or linked refund entries.',
    author: 'recued',kind: 'storage' as const,version: 1,category: 'action' as const,risk_tier: 'destructive' as const,
    tags: ['kernel','reception','payments'],input: { correction_id: null,expected_plan_hash: null,summary: null },
    output: { correction_id: 'correction_id',account_payment_id: 'account_payment_id',account_id: 'account_id',already_applied: 'already_applied' } },
  { slug: 'customer-account-payment-apply',name: 'Record a customer account payment',mcp_exposed: false,
    description: 'After fresh owner review, record one received payment across explicitly linked invoices. Apply all allocations and invoice balances atomically; bind the complete account and installed operations and refuse stale reviews.',
    author: 'recued',kind: 'storage' as const,version: 1,category: 'action' as const,risk_tier: 'destructive' as const,
    tags: ['kernel','reception','payments'],input: { account_payment_id: null,expected_plan_hash: null,summary: null },
    output: { account_payment_id: 'account_payment_id',account_id: 'account_id',already_applied: 'already_applied' } },
  { slug: 'customer-refund-correct',name: 'Correct a recorded customer refund',mcp_exposed: false,
    description: 'After fresh owner review, reverse a mistaken refund record and optionally create a linked replacement in one transaction. Preserve original payment, invoice, credits and refund history. Bind the complete ledger and reject stale or excessive replacements.',
    author: 'recued',kind: 'storage' as const,version: 1,category: 'action' as const,risk_tier: 'destructive' as const,
    tags: ['kernel','reception','payments'],input: { correction_id: null,expected_plan_hash: null,summary: null },
    output: { correction_id: 'correction_id',signoff_id: 'signoff_id',refund_id: 'refund_id',replacement_refund_id: 'replacement_refund_id',already_applied: 'already_applied' } },
  { slug: 'customer-refund-apply',name: 'Review a customer refund',mcp_exposed: false,
    description: 'After fresh owner review, issue a paid invoice credit or record a completed external refund. Bind the original payment and exact ledger. Keep history and reject stale or excessive refunds.',
    author: 'recued',kind: 'storage' as const,version: 1,category: 'action' as const,risk_tier: 'destructive' as const,
    tags: ['kernel','reception','payments'],input: { action_id: null,expected_plan_hash: null,summary: null },output: { action_id: 'action_id',signoff_id: 'signoff_id',kind: 'kind',already_applied: 'already_applied' } },
  {
    slug: 'customer-invoice-credit-correct',name: 'Correct a customer invoice credit',mcp_exposed: false,
    description: 'After owner review, reverse an issued invoice credit and optionally issue a linked replacement in one transaction. Preserve the original credit and payment entries. Bind the complete ledger and installed operations; keep correction history and reject stale reviews.',
    author: 'recued',kind: 'storage' as const,version: 1,category: 'action' as const,risk_tier: 'destructive' as const,
    tags: ['kernel','reception','payments'],input: { correction_id: null,expected_plan_hash: null,summary: null },
    output: { correction_id: 'correction_id',signoff_id: 'signoff_id',credit_id: 'credit_id',invoice_id: 'invoice_id',replacement_credit_id: 'replacement_credit_id',already_applied: 'already_applied' },
  },
  {
    slug: 'customer-invoice-credit',name: 'Issue a customer invoice credit',mcp_exposed: false,
    description: 'After owner review, record an invoice credit and reduce its unpaid balance in one transaction. Keep original totals and payment entries. Bind the full ledger and installed operations; preserve the reason and issue history.',
    author: 'recued',kind: 'storage' as const,version: 1,category: 'action' as const,risk_tier: 'destructive' as const,
    tags: ['kernel','reception','payments'],input: { credit_id: null,expected_plan_hash: null,summary: null },
    output: { credit_id: 'credit_id',signoff_id: 'signoff_id',invoice_id: 'invoice_id',already_applied: 'already_applied' },
  },
  {
    slug: 'customer-payment-correct',name: 'Correct a recorded customer payment',mcp_exposed: false,
    description: 'After owner review, correct or void one recorded customer payment and update its invoice balance in one transaction. Bind the complete original ledger and installed write operations. Preserve encrypted before/after history. A completed correction replays its recorded result.',
    author: 'recued',kind: 'storage' as const,version: 1,category: 'action' as const,risk_tier: 'destructive' as const,
    tags: ['kernel','reception','payments'],input: { correction_id: null,expected_plan_hash: null,summary: null },
    output: { correction_id: 'correction_id',signoff_id: 'signoff_id',payment_id: 'payment_id',invoice_id: 'invoice_id',action: 'action',already_applied: 'already_applied' },
  },
  {
    slug: 'quote-completion-review', name: 'Review customer completion', mcp_exposed: false,
    description: 'After owner approval, close a local task for an accepted delivery or reopen it for customer corrections. Bind the saved released agreement, delivery summary, customer response and exact task version. Preserve payment records. Repeating a completed review returns its recorded action.',
    author: 'recued', kind: 'storage' as const, version: 1, category: 'action' as const,
    risk_tier: 'write' as const, tags: ['kernel', 'reception', 'quotes'],
    input: { completion_id: null, expected_plan_hash: null, summary: null },
    output: { completion_id: 'completion_id', task_id: 'task_id', action: 'action', already_reviewed: 'already_reviewed' },
  },
  {
    slug: 'approval-workflow-continue', name: 'Continue an accepted workflow', mcp_exposed: false,
    description: 'After owner review, complete a bound local task, fulfill a local commitment or start an exact saved recipe with its saved settings. Require recorded customer acceptance and unchanged targets. Recipe operations keep their own approvals. Completed continuations return their existing receipt.',
    author: 'recued', kind: 'storage' as const, version: 1, category: 'action' as const,
    risk_tier: 'write' as const, tags: ['kernel', 'reception', 'approval'],
    input: { endpoint_id: null, intent_id: null, expected_plan_hash: null, summary: null },
    output: { target_kind: 'target_kind', target_id: 'target_id', already_continued: 'already_continued', child_run_id: 'child_run_id' },
  },
  {
    slug: 'quote-signoff-release', name: 'Release accepted quote', mcp_exposed: false,
    description: 'After owner approval, release an exact accepted quote or added-work amendment in one transaction. An initial quote creates a task and invoice and marks the quote won. Added work appends to its existing task and creates only an additional invoice. Refuse changed, expired, cancelled or superseded plans. Repeating a completed release returns its existing references.',
    author: 'recued', kind: 'storage' as const, version: 2, category: 'action' as const,
    risk_tier: 'write' as const, tags: ['kernel', 'reception', 'quotes'],
    input: { signoff_id: null, expected_plan_hash: null, summary: null },
    output: { signoff_id: 'signoff_id', task_id: 'task_id', invoice_id: 'invoice_id', already_released: 'already_released' },
  },
  ...(['create', 'read', 'update', 'delete'] as const).map(action => ({
    slug: `mail-draft-${action}`, mcp_exposed: true, name: `${action[0]!.toUpperCase()}${action.slice(1)} saved email draft`,
    description: 'Manage a local saved draft belonging to the caller. This operation cannot send, schedule or approve a message. Updates and deletion require the current draft revision.',
    author: 'recued', kind: 'storage' as const, version: 1, category: 'data' as const,
    risk_tier: action === 'read' ? 'read' as const : action === 'delete' ? 'destructive' as const : 'write' as const,
    tags: ['kernel', 'mail', 'draft'],
    input: action === 'create' ? { idempotency_key: null, content: null }
      : action === 'read' ? { draft_id: null }
      : action === 'update' ? { draft_id: null, expected_revision: null, content: null }
      : { draft_id: null, expected_revision: null },
    output: action === 'delete' ? { deleted: 'deleted' } : { draft_id: 'draft_id', incarnation: 'incarnation',
      revision: 'revision', content: 'content', sent: 'sent', origin_contract_id: 'origin_contract_id', created_at: 'created_at', updated_at: 'updated_at' },
  })),
  // D-264 — the fifth draft verb, and deliberately NOT part of the map above.
  // Those four say "cannot send, schedule or approve" and touch nothing outside
  // Recued; this one WRITES INTO THE OWNER'S MAILBOX, so it gets its own
  // description rather than inheriting a claim that would be false for it.
  {
    "slug": "mail-draft-save-to-mailbox",
    // ⛔ NOT `mcp_exposed`, unlike the four draft verbs above — and the omission
    // is the deliberate act this field's own contract asks for ("fail-closed is
    // the default; exposure is the deliberate act").
    //
    // Those four are local-only and say so; this one writes into the owner's
    // mailbox, where the copy syncs to their devices and reads as something
    // they wrote. `mail-send` — the other kernel verb that leaves Recued — is
    // fenced the same way, grant or no grant, so exposing this one would make
    // the mailbox reachable over MCP by the one door the send fence was built
    // to close. Recipes reach it through the ordinary gate; the owner's own
    // surfaces reach it directly. Open it later with evidence, not by default.
    "name": "Save an email draft into the mailbox",
    "description": "Copy a saved draft into the mail account's own Drafts folder, where it appears in the owner's mail app and syncs to their devices. This operation does NOT send: the message is parked, and sending it remains a separate action the owner takes. Re-exporting the same draft updates the mailbox copy where the provider allows it. Attachments stay in Recued.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": ["kernel", "mail", "draft"],
    "input": {
      "draft_id": null
    },
    "output": {
      "draft_id": "draft_id",
      "source_id": "source_id",
      "saved_at": "saved_at",
      "replaced": "replaced",
      "warnings": "warnings"
    }
  },
  {
    "slug": "preapproval-request",
    "mcp_exposed": true,
    "name": "Request future execution approval",
    "description": "Prepare one concrete future recipe execution or saved mail draft for the owner's review. Returns a proposal reference and status. Only the owner can approve through the protected review surface; this operation cannot approve, send, arm, or schedule by itself.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "read",
    "tags": ["kernel", "approval", "schedule"],
    "input": {
      "idempotency_key": null,
      "subject": null,
      "activation": null,
      "decision_deadline": null,
      "dispatch_deadline": null
    },
    "output": {
      "proposal_id": "proposal_id",
      "revision": "revision",
      "future_execution_ref": "future_execution_ref",
      "status": "status",
      "coverage": "coverage",
      "eligible_members": "eligible_members",
      "uncovered_calls": "uncovered_calls"
    }
  },
  {
    "slug": "ai-classify",
    "name": "AI Classifier",
    "description": "Picks one category from a provided list that best fits the input data. Returns the chosen category, a confidence score (0-1), and a one-sentence reasoning. Use this when you need the LLM to pick a label from a closed set — e.g., deal health tier, intent bucket, risk level — rather than write free-form text.",
    "author": "recued",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "classification",
      "labeling"
    ],
    "input": {
      "llm.data": null,
      "llm.categories": null,
      "llm.context": null,
      "llm.model_hint": null,
      "llm.id_field": ""
    },
    "output": {
      "category": "category",
      "confidence": "confidence",
      "reasoning": "reasoning"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "temperature_zero",
      "dedup_key": [
        "source_record_hash",
        "producer_version_hash"
      ],
      "regen_triggers": [
        "source_change",
        "producer_change",
        "drift_significant",
        "manual"
      ]
    }
  },
  {
    "slug": "ai-compare",
    "name": "AI Comparator",
    "description": "Compares two pieces of data and produces a structured diff: concrete differences, concrete similarities, and a one-sentence recommendation. Optional llm.dimensions array focuses the comparison (e.g. ['price', 'features', 'support']). Use this for competitor analysis, proposal comparisons, and A/B recommendations.",
    "author": "recued",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "comparison",
      "analysis"
    ],
    "input": {
      "llm.data_a": null,
      "llm.data_b": null,
      "llm.dimensions": null,
      "llm.model_hint": null
    },
    "output": {
      "differences": "differences",
      "similarities": "similarities",
      "recommendation": "recommendation"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "temperature_zero",
      "dedup_key": [
        "source_record_hash",
        "source_b_hash",
        "producer_version_hash"
      ],
      "regen_triggers": [
        "source_change",
        "producer_change",
        "manual"
      ]
    }
  },
  {
    "slug": "ai-extract",
    "name": "AI Field Extractor",
    "description": "Extracts a caller-specified set of fields from unstructured input (email body, meeting transcript, document, etc.) into a flat object. Fields not present in the source are returned as null — the LLM is instructed never to invent values. Returns an object whose keys match the llm.fields input array — access fields directly as {{step.extract.FIELD_NAME}} in recipes. Use this for parsing signatures, pulling deal terms out of emails, or any structured extraction task.",
    "author": "recued",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "extraction",
      "parsing"
    ],
    "input": {
      "llm.data": null,
      "llm.fields": null,
      "llm.context": null,
      "llm.model_hint": null,
      "llm.id_field": ""
    },
    "output": {
      "extracted": "dynamic_fields_per_llm_fields_input"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "temperature_zero",
      "dedup_key": [
        "source_record_hash",
        "producer_version_hash"
      ],
      "regen_triggers": [
        "source_change",
        "producer_change",
        "drift_significant",
        "manual"
      ]
    }
  },
  {
    "slug": "ai-generate",
    "name": "AI Content Generator",
    "description": "Generates a piece of content from supplied data and a template_type (e.g. 'email', 'meeting_agenda', 'case_study', 'follow_up'). Optional llm.tone (default 'neutral') steers voice. Returns a single 'content' field ready for display or copy-paste. Use this when the recipe needs to draft text grounded in CRM data.",
    "author": "recued",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "generation",
      "drafting"
    ],
    "input": {
      "llm.data": null,
      "llm.template_type": null,
      "llm.tone": null,
      "llm.model_hint": null,
      "llm.id_field": ""
    },
    "output": {
      "content": "content"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "accept_noise_floor",
      "dedup_key": [
        "source_record_hash",
        "producer_version_hash",
        "template_hash"
      ],
      "regen_triggers": [
        "source_change",
        "template_change",
        "producer_change",
        "manual"
      ]
    }
  },
  {
    "slug": "ai-prompt",
    "name": "AI Custom Prompt",
    "description": "Uncontracted escape hatch for cases where none of the structured AI functions fit. The recipe supplies a raw llm.system_prompt and llm.prompt; the executor passes them straight through to the configured LLM and returns whatever comes back (parsed as JSON if llm.output_format is 'json', otherwise as plain text). Use this as a last resort — prefer ai-classify, ai-score, ai-extract, ai-summarize, ai-sentiment, ai-compare, ai-generate, ai-translate, or ai-rewrite whenever one of them fits the job.",
    "author": "recued",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "prompt",
      "freeform"
    ],
    "input": {
      "llm.system_prompt": null,
      "llm.prompt": null,
      "llm.instruction_block": null,
      "llm.data_block": null,
      "llm.output_format": null,
      "llm.model_hint": null,
      "llm.allow_search": null
    },
    "output": {
      "result": "result"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "configurable",
      "dedup_key": [
        "source_record_hash",
        "prompt_hash",
        "producer_version_hash"
      ],
      "regen_triggers": [
        "source_change",
        "prompt_change",
        "producer_change",
        "manual"
      ]
    }
  },
  {
    "slug": "ai-rewrite",
    "name": "AI Rewriter",
    "description": "Rewrites input text in a specified style (e.g. 'formal', 'friendly', 'concise', 'executive_summary') while preserving the original meaning. Optional llm.instructions add specific constraints like 'keep under 150 words' or 'remove technical jargon'. Use this for email tone adjustment, proposal cleanup, and content polishing.",
    "author": "recued",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "rewriting",
      "editing"
    ],
    "input": {
      "llm.data": null,
      "llm.style": null,
      "llm.instructions": null,
      "llm.model_hint": null,
      "llm.id_field": ""
    },
    "output": {
      "rewritten": "rewritten"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "accept_noise_floor",
      "dedup_key": [
        "source_record_hash",
        "producer_version_hash",
        "style_hash"
      ],
      "regen_triggers": [
        "source_change",
        "style_change",
        "producer_change",
        "manual"
      ]
    }
  },
  {
    "slug": "ai-score",
    "name": "AI Scorer",
    "description": "Scores input data against a list of criteria on a configurable scale. Returns an overall score (average, one decimal), a per-criterion breakdown with individual scores and short notes, and a 2-3 sentence reasoning. Use this for health scores, risk assessments, fit evaluations, and any task where the end user wants a numeric assessment with an explanation.",
    "author": "recued",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "scoring",
      "evaluation"
    ],
    "input": {
      "llm.data": null,
      "llm.criteria": null,
      "llm.scale": null,
      "llm.model_hint": null,
      "llm.id_field": ""
    },
    "output": {
      "score": "score",
      "breakdown": "breakdown",
      "reasoning": "reasoning"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "temperature_zero",
      "dedup_key": [
        "source_record_hash",
        "producer_version_hash"
      ],
      "regen_triggers": [
        "source_change",
        "producer_change",
        "drift_significant",
        "manual"
      ]
    }
  },
  {
    "slug": "ai-sentiment",
    "name": "AI Sentiment Analyzer",
    "description": "Classifies the overall sentiment of input text as positive, neutral, or negative, with a numeric score between -1 and 1 and a list of short signal phrases that justified the verdict. Use this on customer emails, support replies, review text, or NPS comments to flag escalations or highlight wins.",
    "author": "recued",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "sentiment",
      "analysis"
    ],
    "input": {
      "llm.data": null,
      "llm.model_hint": null,
      "llm.id_field": ""
    },
    "output": {
      "sentiment": "sentiment",
      "score": "score",
      "signals": "signals"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "temperature_zero",
      "dedup_key": [
        "source_record_hash",
        "producer_version_hash"
      ],
      "regen_triggers": [
        "source_change",
        "producer_change",
        "drift_significant",
        "manual"
      ]
    }
  },
  {
    "slug": "ai-summarize",
    "name": "AI Summarizer",
    "description": "Produces a short summary (length configurable via llm.max_length, default 200 words) and 3-5 extracted key points from long-form input such as meeting notes, thread transcripts, or support tickets. Optional llm.focus steers the summary toward a specific angle (e.g. 'risks and blockers', 'customer needs').",
    "author": "recued",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "summarization",
      "synthesis"
    ],
    "input": {
      "llm.data": null,
      "llm.max_length": null,
      "llm.focus": null,
      "llm.model_hint": null,
      "llm.id_field": ""
    },
    "output": {
      "summary": "summary",
      "key_points": "key_points"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "accept_noise_floor",
      "dedup_key": [
        "source_record_hash",
        "producer_version_hash"
      ],
      "regen_triggers": [
        "source_change",
        "producer_change",
        "manual"
      ]
    }
  },
  {
    "slug": "ai-translate",
    "name": "AI Translator",
    "description": "Translates input text into the specified target_language (either a natural name like 'French' or an ISO 639-1 code). Returns the translated text, the detected source language as an ISO 639-1 code, and a confidence score. Use this for inbound localization, cross-border outreach, and multilingual support workflows.",
    "author": "recued",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "translation",
      "localization"
    ],
    "input": {
      "llm.data": null,
      "llm.target_language": null,
      "llm.model_hint": null,
      "llm.id_field": ""
    },
    "output": {
      "translated": "translated",
      "source_language": "source_language",
      "confidence": "confidence"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "temperature_zero",
      "dedup_key": [
        "source_record_hash",
        "producer_version_hash",
        "target_lang"
      ],
      "regen_triggers": [
        "source_change",
        "lang_change",
        "producer_change",
        "manual"
      ]
    }
  },
  {
    "slug": "ai-embed",
    "name": "AI Embed",
    "description": "Compute an embedding vector for input text. Routes to the dedicated embeddings slot configured in Settings → AI/Models (OpenAI text-embedding-3-* / Google text-embedding-004 / an openai-compatible endpoint). Returns the float vector, its dimensions, and the provider's model identifier. Anthropic does not publish a public embeddings model — configure an OpenAI / Google / openai-compatible provider on the embeddings slot.",
    "author": "recued",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "ai",
      "embeddings",
      "vector"
    ],
    "input": {
      "llm.data": null,
      "llm.dimensions": null
    },
    "output": {
      "vector": "vector",
      "dimensions": "dimensions",
      "model": "model"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "temperature_zero",
      "dedup_key": [
        "source_record_hash",
        "model_id"
      ],
      "regen_triggers": [
        "source_change",
        "model_change",
        "manual"
      ]
    }
  },
  {
    "slug": "core-ai-embed",
    "name": "AI Embed",
    "description": "Compute an embedding vector for input text. Routes to the dedicated embeddings slot configured in Settings → AI/Models (OpenAI text-embedding-3-* / Google text-embedding-004 / an openai-compatible endpoint). Returns the float vector, its dimensions, and the provider's model identifier. Anthropic does not publish a public embeddings model — configure an OpenAI / Google / openai-compatible provider on the embeddings slot.",
    "author": "recued-core",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "embeddings",
      "vector"
    ],
    "input": {
      "llm.data": null,
      "llm.dimensions": null
    },
    "output": {
      "vector": "vector",
      "dimensions": "dimensions",
      "model": "model"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "temperature_zero",
      "dedup_key": [
        "source_record_hash",
        "model_id"
      ],
      "regen_triggers": [
        "source_change",
        "model_change",
        "manual"
      ]
    }
  },
  {
    "slug": "annotation-create",
    "name": "Create or replace an annotation",
    "description": "Recipe-friendly write into the annotations sidecar. Accepts `target` as a combined `<collection>:<id>` string (e.g., `contact:jane@acme.com`) — the kernel adapter splits on the FIRST colon. `<collection>` is the CANONICAL bare collection name (`contact` / `mail` / `calendar`), NOT a `data.`-prefixed path: it is stored verbatim as `target_collection` and the per-record read path (`{{data.<collection>.<id>.annotations.<key>}}`) queries the bare name, so a `data.contact:` target writes a row no ref can ever read. `key` follows canonical-shapes.md (snake_case, dotted hierarchy ok), `value` is any JSON; optional `confidence` (0–1) is folded into the stored value as `{ value, confidence }` so consumers reading per-record refs see both. Idempotent on (target, key): re-runs replace the prior row's value rather than appending — engine deletes the previous annotation row before insert. `source_record_hash` is required wire-side and names the source record's content, so a changed source reads as stale. (`recipe_hash` was RETIRED \u2014 D-120: no author could produce a correct one, since the recipe hash covers the step's own args.)",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "annotation",
      "warehouse",
      "write",
      "graph-builder"
    ],
    "input": {
      "target": null,
      "key": null,
      "value": null,
      "confidence": null,
      "authored_by_recipe_id": null,
      "source_record_hash": null,
      "model_used": null
    },
    "output": {
      "annotation_id": "annotation_id",
      "annotation": "annotation"
    }
  },
  {
    "slug": "annotation-delete",
    "name": "Delete annotations by filter",
    "description": "Bulk-delete the annotations THIS RECIPE wrote that match the filter. A recipe deletes only its own: the author is always the running recipe, whatever the step names, because housekeeping re-derives other annotations and the server keeps system state in some. At least one filter field is required, so an empty filter is refused rather than read as 'everything I wrote'. Returns the number of rows removed.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "annotation",
      "warehouse",
      "delete"
    ],
    "input": {
      "target_collection": null,
      "target_id": null,
      "key": null,
      "authored_by_recipe_id": null,
      "since": null,
      "until": null
    },
    "output": {
      "ok": "ok",
      "deleted": "deleted"
    }
  },
  {
    "slug": "annotation-list",
    "name": "List annotations",
    "description": "Bulk-read annotations from the warehouse. Filters AND together; absent fields don't restrict. Indexes cover (target_collection, target_id) for per-record queries and (key) for cross-record bulk queries.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "annotation",
      "warehouse",
      "list"
    ],
    "input": {
      "target_collection": null,
      "target_id": null,
      "key": null,
      "authored_by_recipe_id": null,
      "since": null,
      "until": null,
      "limit": null
    },
    "output": {
      "annotations": "annotations"
    }
  },
  {
    "slug": "annotation-search",
    "name": "Full-text search across annotations",
    "description": "Run a SQLite FTS5 query against annotation values. Optional filters narrow by key or target_collection. Values larger than 64 KB (CAS-backed) are NOT indexed — documented limit, same as the shared store.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "annotation",
      "warehouse",
      "search",
      "fts"
    ],
    "input": {
      "query": null,
      "key": null,
      "target_collection": null,
      "limit": null
    },
    "output": {
      "matches": "matches"
    }
  },
  {
    "slug": "calendar-create",
    "name": "Create an event on a warehouse calendar collection",
    "description": "Push a new event to the provider on the named calendar instance, then reflect the verified canonical event back into the warehouse. Not idempotent — re-fire creates duplicates; authors that might re-fire dedupe via `shared.*` snapshots keyed by `ical_uid`, or list by `ical_uid` first. `event.ical_uid` gives the event a UID of the caller's — an emailed invite's own, so its later updates find it by `calendar-list`'s `ical_uid` — kept by CalDAV (when safe as a file name), the local calendar and Google (as an import); Outlook assigns its own, and the returned `ical_uid` says which was kept. A recipe that keeps the event up to date may also send `last_written`, what it last wrote for it by the event's own field names: adding it again after it was taken off the calendar then asks the owner, whatever they allowed ahead. Returns `{ source_id, ical_uid }` on verified success. Rejects with `CALENDAR_CAPABILITY_DENIED` when caps lack `create_event`, `CALENDAR_QUOTA_EXCEEDED` on provider 429, `CALENDAR_IO_ERROR` for network / 5xx (outcome unknown — may have landed on the provider; the next sync tick reflects whatever actually happened).",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "calendar",
      "warehouse",
      "create"
    ],
    "input": {
      "slug": null,
      "calendar_id": null,
      "event": null
    },
    "output": {
      "source_id": "source_id",
      "ical_uid": "ical_uid"
    },
    "writes": {
      "collection": "calendar",
      "id_output_field": "source_id"
    }
  },
  {
    "slug": "calendar-delete",
    "name": "Delete an event from a warehouse calendar collection",
    "description": "Remove one event from the provider on the named calendar instance, then drop the warehouse row on verified success. Idempotent at the provider — re-invoking on a deleted event throws `CALENDAR_EVENT_NOT_FOUND`. `scope` controls recurring-series semantics: `'this_instance'` (default) deletes one occurrence; `'this_and_future'` truncates the series (gcal/graph only); `'series'` removes the master and every override. Returns `{ deleted: true, source_id }` on success (`source_id` echoes the removed event so callers + the D-120 provenance link can name it after the row is gone).",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "destructive",
    "tags": [
      "kernel",
      "calendar",
      "warehouse",
      "delete"
    ],
    "input": {
      "slug": null,
      "source_id": null,
      "scope": null
    },
    "output": {
      "deleted": "deleted",
      "source_id": "source_id"
    },
    "writes": {
      "collection": "calendar",
      "id_output_field": "source_id"
    }
  },
  {
    "slug": "calendar-get",
    "name": "Fetch one event from a warehouse calendar collection",
    "description": "Return the full canonical event JSON for the given `source_id` on the named calendar instance. Reads the warehouse only — the adapter is never consulted. Missing events return `{ record: null }`; use `calendar-stat` first when the caller wants to branch on existence without paying for the JSON payload. Recipes typically pair `calendar-list` (rows) with `calendar-get` (full payload for transform / ai-summarize).",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "calendar",
      "warehouse",
      "get"
    ],
    "input": {
      "slug": null,
      "source_id": null
    },
    "output": {
      "record": "record"
    }
  },
  {
    "slug": "calendar-list",
    "name": "List events from a warehouse calendar collection",
    "description": "Read hot-field rows from `data.calendar.{slug}.*`, or from every calendar when `slug` is empty, ordered by `start_at` ascending. Rows read from every calendar carry `collection_slug`, the calendar each is in. Filters: `calendar_id` (target one calendar on the account), `ical_uid` (every row of one iCalendar UID — the event an emailed invite is about, wherever its time has moved), `since` / `until` (unix-ms range on when an event starts on the owner's clock — an all-day event at the local midnight of its first day, so a window for the owner's day takes that day's all-day events), `status` ('confirmed' | 'cancelled' | 'tentative'). Rows come in that order, a day's all-day events before its first timed one. To show an event's time, `map` its rows through `event_when` with `time_zone: {{context.server.time_zone}}` — never `date_format` over `start_at`, which prints an all-day event as a clock time on the wrong day. Each row carries its `source_id`, the id `calendar-update` / `calendar-delete` / `calendar-rsvp` take. Returns metadata only — descriptions and attendee detail come from `calendar-get`. Reads the warehouse only; the adapter is never consulted on this path. Returns empty when no events match the filter.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "calendar",
      "warehouse",
      "list"
    ],
    "input": {
      "slug": null,
      "calendar_id": null,
      "ical_uid": null,
      "since": null,
      "until": null,
      "status": null,
      "limit": null
    },
    "output": {
      "records": "records"
    }
  },
  {
    "slug": "calendar-rsvp",
    "name": "Respond to a calendar invitation on the signed-in user's behalf",
    "description": "Submit an RSVP (`accepted` / `declined` / `tentative`) for the signed-in user on one event of the named calendar instance, then reflect the verified canonical event (with the updated attendee row) back into the warehouse. Rejects with `CALENDAR_ATTENDEE_NOT_SELF` when the user isn't an attendee, `CALENDAR_CAPABILITY_DENIED` when caps lack `rsvp` (CalDAV servers without iTIP support land here). Optional `comment` rides on the iTIP REPLY where the provider supports it (gcal yes, graph no).",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "calendar",
      "warehouse",
      "rsvp"
    ],
    "input": {
      "slug": null,
      "source_id": null,
      "response": null,
      "comment": null
    },
    "output": {
      "source_id": "source_id",
      "response_status": "response_status"
    }
  },
  {
    "slug": "calendar-search",
    "name": "Full-text search across warehouse calendar events",
    "description": "Run a SQLite FTS5 query over `summary` + `description` + `location` for events on the named calendar instance. Returns ranked hot-field rows with snippet (lower rank = better; FTS5 BM25). Descriptions above 64 KB are stored in CAS and NOT FTS-indexed (documented limit matching mail / shared). Pair with `calendar-get` to fetch the hit's full payload. Rejects with `CALENDAR_CAPABILITY_DENIED` when the adapter reports `search: 'none'`.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "calendar",
      "warehouse",
      "search",
      "fts"
    ],
    "input": {
      "slug": null,
      "query": null,
      "limit": null
    },
    "output": {
      "matches": "matches"
    }
  },
  {
    "slug": "calendar-stat",
    "name": "Stat one event in a warehouse calendar collection",
    "description": "Cheap metadata read for a single event on the named calendar instance — `{ exists, start_at?, end_at?, status?, attendee_count?, last_modified_at? }`. Missing events surface as `{ exists: false }` (not an error) so recipes can use calendar-stat as a presence probe without try/catch. Other adapter failures (permission, IO) propagate as typed errors.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "calendar",
      "warehouse",
      "stat"
    ],
    "input": {
      "slug": null,
      "source_id": null
    },
    "output": {
      "exists": "exists",
      "start_at": "start_at",
      "end_at": "end_at",
      "status": "status",
      "attendee_count": "attendee_count",
      "last_modified_at": "last_modified_at"
    }
  },
  {
    "slug": "calendar-update",
    "name": "Patch an event on a warehouse calendar collection",
    "description": "Apply a partial patch to one event on the named calendar instance, then reflect the verified canonical event back into the warehouse. Idempotent at the provider level — repeating a no-op patch is safe. `scope` controls recurring-series semantics: `'this_instance'` (default) edits one occurrence; `'this_and_future'` truncates the master series and creates a new one starting at this instance (gcal/graph only — caldav rejects with `CALENDAR_RRULE_UNSUPPORTED`); `'series'` patches the master RRULE. A recipe that keeps the event up to date may also send `last_written`, what it last wrote there by the event's own field names: a value changed since is then replaced only after the owner is asked, whatever they allowed ahead. Returns `{ source_id }` on verified success.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "calendar",
      "warehouse",
      "update"
    ],
    "input": {
      "slug": null,
      "source_id": null,
      "patch": null,
      "scope": null
    },
    "output": {
      "source_id": "source_id"
    },
    "writes": {
      "collection": "calendar",
      "id_output_field": "source_id"
    }
  },
  {
    "slug": "commitment-cancel",
    "name": "Cancel commitment",
    "description": "Move a commitment's lifecycle_state to 'cancelled'. Allowed from 'pending' or 'expired'. Terminal lifecycle states (already 'fulfilled' / 'cancelled') reject the move. Stamps state_changed_at + lifecycle_changed_at.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "commitment",
      "work-entity",
      "lifecycle"
    ],
    "input": {
      "id": null,
      "cancelled_at": null
    },
    "writes": {
      "collection": "commitment",
      "id_output_field": "commitment.id"
    },
    "output": {
      "commitment": "commitment"
    }
  },
  {
    "slug": "commitment-create",
    "name": "Create commitment",
    "description": "Create a commitment on the chosen Source. lifecycle_state defaults to 'pending'; due_status is derived from promised_for_at (no_deadline / not_due) at create time. expiry_policy defaults to 'escalate_overdue' so monetary + counterparty commitments escalate at the deadline instead of silently expiring (§ A.1.3 invariant). Returns the canonical commitment record. Optional idempotency_key switches to atomic create-or-reuse on one deterministic Recued-local id: a repeat with the same key returns the record it made (a deleted one is refused, not revived); it cannot route to a vendor Source.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "commitment",
      "work-entity",
      "write"
    ],
    "input": {
      "direction": null,
      "statement": null,
      "idempotency_key": null,
      "derivation": null,
      "promised_at": null,
      "promised_for_at": null,
      "expiry_policy": null,
      "derivation_confidence": null,
      "monetary_value": null,
      "counterparty_contact_id": null,
      "derived_from_mail_thread_id": null,
      "derived_from_meeting_id": null,
      "blocks_task_ids": null,
      "blocks_project_ids": null,
      "source_id": null,
      "evidence_blob": null
    },
    "writes": {
      "collection": "commitment",
      "id_output_field": "commitment.id"
    },
    "output": {
      "commitment": "commitment"
    }
  },
  {
    "slug": "commitment-propose",
    "name": "Propose commitment",
    "description": "Create a commitment through the review-then-approve PROPOSAL surface (D-192 F1). Same input + mint effect as commitment-create, but the slug rides the commitment-proposal approval LIFT (op-risk-admission.ts): the dispatch HOLDS at the D-157 gate for EVERY actor — including unattended system fires — and the commitment mints only when the owner approves (optionally editing statement / deadline / direction / counterparty in the D-173 inbox first). The commitment-evidence capture producer is the primary caller; a recipe may also propose-for-review deliberately. Optional idempotency_key switches to atomic create-or-reuse on one deterministic Recued-local id: a repeat with the same key returns the record it made (a deleted one is refused, not revived); it cannot route to a vendor Source.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "commitment",
      "work-entity",
      "write",
      "proposal"
    ],
    "input": {
      "direction": null,
      "statement": null,
      "idempotency_key": null,
      "derivation": null,
      "promised_at": null,
      "promised_for_at": null,
      "expiry_policy": null,
      "derivation_confidence": null,
      "monetary_value": null,
      "counterparty_contact_id": null,
      "derived_from_mail_thread_id": null,
      "derived_from_meeting_id": null,
      "blocks_task_ids": null,
      "blocks_project_ids": null,
      "source_id": null,
      "evidence_blob": null
    },
    "writes": {
      "collection": "commitment",
      "id_output_field": "commitment.id"
    },
    "output": {
      "commitment": "commitment"
    }
  },
  {
    "slug": "commitment-fulfill",
    "name": "Fulfill commitment",
    "description": "Move a commitment's lifecycle_state to 'fulfilled'. Allowed from 'pending' always; from 'expired' only when expiry_policy is 'escalate_overdue' or 'indefinite' (the load-bearing § A.1.3 invariant — strict_expire commitments stay terminal at the deadline). Stamps state_changed_at + lifecycle_changed_at.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "commitment",
      "work-entity",
      "lifecycle"
    ],
    "input": {
      "id": null,
      "fulfilled_at": null
    },
    "writes": {
      "collection": "commitment",
      "id_output_field": "commitment.id"
    },
    "output": {
      "commitment": "commitment"
    }
  },
  {
    "slug": "commitment-update",
    "name": "Update commitment",
    "description": "Patch metadata fields on an existing commitment. lifecycle_state and due_status are NOT mutable here — use commitment-fulfill / commitment-cancel for lifecycle moves; the substrate's due_status sweep tracks deadline crossings. Source identity is inherited from the row.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "commitment",
      "work-entity",
      "write"
    ],
    "input": {
      "id": null,
      "statement": null,
      "promised_for_at": null,
      "expiry_policy": null,
      "monetary_value": null,
      "counterparty_contact_id": null,
      "derivation_confidence": null,
      "blocks_task_ids": null,
      "blocks_project_ids": null
    },
    "writes": {
      "collection": "commitment",
      "id_output_field": "commitment.id"
    },
    "output": {
      "commitment": "commitment"
    }
  },
  {
    "slug": "connection",
    "name": "Connection (direct)",
    "description": "HOST dispatch primitive for outbound calls against an enrolled connection record — NOT a recipe ingredient. Its three callers are D-234 peer exchange (peer-ask delivery, the answer going home, withdrawal notices); each pins connection_kind and pins the tool to a literal constant, and each dispatches run-less on purpose, because preflight is a property of a RUN and there is none here. Recipes are refused on BOTH roads (§ 234.4p.16c): a literal bind fails authoring validation (connection_direct_not_recipe_bindable) and a resolved bind — including the templated `{{config.slug}}` shape a validator cannot see — fails at the adapter (CONNECTION_DIRECT_NOT_RECIPE_BINDABLE, keyed on `stepMeta` presence, which the engine sets for every step and the host callers never pass). To reach a connection FROM a recipe, call the operation its pack declares: enrolling an MCP connection generates one op per tool, each with its own risk tier and approval. Wrapper ingredients with `kind: 'connection'` share this adapter but are ordinary ingredients carrying their own per-op declarations. `permission` here is an AUDIT INTENT string, never a gate (it only fills the activity row's intent column), and `risk_tier: 'admin'` is not one either — at the contract-less owner ceiling admin RELAXES to silent, which is why the run-less host callers raise nothing. Per-kind input, flat: mcp = `tool` + `args` (or `resource` / `resources_list`); notification = the subtype's payload fields (`text` / `title` / `link_url`). THE api KIND IS UNREACHABLE THROUGH THIS SLUG: `method` is a D-112 ENGINE_LOCKED_INPUT_KEY, stripped from every untrusted step input, and only a catalog-gateway `surface_dispatch` skips that strip — which never targets this slug. Use a catalog op for HTTP.",
    "author": "recued",
    "kind": "connection",
    "version": 1,
    "category": "action",
    "risk_tier": "admin",
    "permission": "connection.direct",
    "tags": [
      "kernel",
      "connection",
      "advanced"
    ],
    "input": {
      "connection_kind": null,
      "connection": null
    },
    "output": {
      "result": "result",
      "status": "status",
      "headers": "headers"
    }
  },
  {
    "slug": "connection-mcp-read",
    "name": "MCP Tool Call (read)",
    "description": "Kernel dispatch surface for a READ-classified tool on an enrolled MCP connection (D-177 P2b). Backs the chat Tier-3 path: the chat agent's `<connection>.<tool>` call routes through the run-ingredient kernel recipe onto this manifest, so the commit Gateway stamps the action envelope and the policy verdict applies like every other dispatch. The read tier is not self-declared at call time — the server's connection-adapter gate re-checks the user's per-tool classification (Settings → Connections → Tools) at dispatch and refuses any tool the user has not enabled and classified 'read' (MCP_TOOL_NOT_CLASSIFIED). connection_kind is pinned to 'mcp' by the same gate. Recipes may bind this directly, subject to the identical classification gate. There is no escape hatch for an UNCLASSIFIED tool: the admin-tier `connection` slug this line used to name is a host primitive recipes are now refused on (§ 234.4p.16c). Classify the tool under Settings → Connections → Tools, or call the op the connection's generated pack declares for it.",
    "author": "recued",
    "kind": "connection",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "permission": "connection.mcp_tool",
    "tags": [
      "kernel",
      "connection",
      "mcp",
      "chat"
    ],
    "input": {
      "connection_kind": "mcp",
      "connection": null,
      "tool": null,
      "args": {}
    },
    "output": {
      "result": "result"
    }
  },
  {
    "slug": "connection-mcp-write",
    "name": "MCP Tool Call (write)",
    "description": "Kernel dispatch surface for a WRITE-classified tool on an enrolled MCP connection (D-177 P2b). Backs the chat Tier-3 path: the chat agent's `<connection>.<tool>` call routes through the run-ingredient kernel recipe onto this manifest, so the commit Gateway stamps the action envelope and the policy verdict applies like every other dispatch — and because it is a write, in the owner's chat (which follows each op's approval) a write-classified external tool call holds for approval instead of dispatching immediately (the D-177 N.12 hole closure). The server's connection-adapter gate re-checks the user's per-tool classification (Settings → Connections → Tools) at dispatch and refuses any tool the user has not enabled and classified (MCP_TOOL_NOT_CLASSIFIED); read-classified tools pass (over-gating is safe). connection_kind is pinned to 'mcp' by the same gate. Recipes may bind this directly, subject to the identical gates. There is no escape hatch for an UNCLASSIFIED tool: the admin-tier `connection` slug this line used to name is a host primitive recipes are now refused on (§ 234.4p.16c). Classify the tool under Settings → Connections → Tools, or call the op the connection's generated pack declares for it.",
    "author": "recued",
    "kind": "connection",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "permission": "connection.mcp_tool",
    "tags": [
      "kernel",
      "connection",
      "mcp",
      "chat"
    ],
    "input": {
      "connection_kind": "mcp",
      "connection": null,
      "tool": null,
      "args": {}
    },
    "output": {
      "result": "result"
    }
  },
  {
    "slug": "contact-resolve",
    "name": "Resolve a contact",
    "description": "Resolve a local contact_id from a single identifier — email, phone, alias, or a { platform, id } pair. Exactly one identifier must be supplied (zero or more than one is a bad_request the handler raises). The email path walks the D-138 merged_into chain so a stale post-merge address still surfaces the surviving canonical contact. Read-only — never writes data.contact. Returns { contact_id, confidence, alternatives, contact }: contact_id is null on a miss (with alternatives carrying candidate contact_ids for an ambiguous phone / alias lookup); confidence is 0 on a miss and up to 1.0 on a confident hit; contact is the full record when resolved. Pairs with contact-upsert — upsert writes the row, resolve reads an identifier back to its contact_id (e.g. to attach an extracted counterparty email to a commitment).",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "contact",
      "warehouse",
      "read",
      "resolver"
    ],
    "input": {
      "email": "",
      "phone": "",
      "alias": "",
      "platform_id": ""
    },
    "output": {
      "contact_id": "contact_id",
      "confidence": "confidence",
      "alternatives": "alternatives",
      "contact": "contact"
    }
  },
  {
    "slug": "contact-business-context",
    "name": "Read contact business context",
    "description": "Recompute a zero-AI, metadata-only business relationship projection for one exact contact email. as_of is the current evaluation clock; known_before_at is the source-event cutoff that prevents the current mail from manufacturing prior familiarity. Reads existing contact/company, deal, task, calendar, booking, and project relationships without creating a cache or table. Returns counts with explicit complete/partial/not_configured/unavailable coverage and one mutually-exclusive strongest level (none, known, historical, active), so correlated facts can contribute at most one recipe signal. Never returns mail or calendar bodies, work-item titles, deal names, or company names.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "contact",
      "relationships",
      "deterministic",
      "read"
    ],
    "input": {
      "email": null,
      "as_of": null,
      "known_before_at": null
    },
    "output": {
      "as_of": "as_of",
      "known_before_at": "known_before_at",
      "identity": "identity",
      "deals": "deals",
      "tasks": "tasks",
      "calendar": "calendar",
      "bookings": "bookings",
      "projects": "projects",
      "level": "level",
      "active_families": "active_families",
      "historical_families": "historical_families"
    }
  },
  {
    "slug": "contact-upsert",
    "name": "Upsert a contact",
    "description": "Idempotent upsert into data.contact keyed on the canonical email. Supplied display_name + last_interaction + first_seen merge with the existing row when present (first-seen-wins on first_seen, latest-wins on last_interaction). The underlying ContactStore canonicalizes the email (lowercases, strips +suffix per RFC 5322 conventions) before the upsert.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "contact",
      "warehouse",
      "write",
      "graph-builder"
    ],
    "input": {
      "email": null,
      "display_name": null,
      "last_interaction": null,
      "first_seen": null
    },
    "output": {
      "contact": "contact"
    }
  },
  {
    "slug": "core-ai-classify",
    "name": "AI Classifier",
    "description": "Picks one category from a provided list that best fits the input data. Returns the chosen category, a confidence score (0-1), and a one-sentence reasoning. Use this when you need the LLM to pick a label from a closed set — e.g., deal health tier, intent bucket, risk level — rather than write free-form text.",
    "author": "recued-core",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "classification",
      "labeling"
    ],
    "input": {
      "llm.data": null,
      "llm.categories": null,
      "llm.context": null,
      "llm.model_hint": null,
      "llm.id_field": ""
    },
    "output": {
      "category": "category",
      "confidence": "confidence",
      "reasoning": "reasoning"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "temperature_zero",
      "dedup_key": [
        "source_record_hash",
        "producer_version_hash"
      ],
      "regen_triggers": [
        "source_change",
        "producer_change",
        "drift_significant",
        "manual"
      ]
    }
  },
  {
    "slug": "core-ai-compare",
    "name": "AI Comparator",
    "description": "Compares two pieces of data and produces a structured diff: concrete differences, concrete similarities, and a one-sentence recommendation. Optional llm.dimensions array focuses the comparison (e.g. ['price', 'features', 'support']). Use this for competitor analysis, proposal comparisons, and A/B recommendations.",
    "author": "recued-core",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "comparison",
      "analysis"
    ],
    "input": {
      "llm.data_a": null,
      "llm.data_b": null,
      "llm.dimensions": null,
      "llm.model_hint": null
    },
    "output": {
      "differences": "differences",
      "similarities": "similarities",
      "recommendation": "recommendation"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "temperature_zero",
      "dedup_key": [
        "source_record_hash",
        "source_b_hash",
        "producer_version_hash"
      ],
      "regen_triggers": [
        "source_change",
        "producer_change",
        "manual"
      ]
    }
  },
  {
    "slug": "core-ai-extract",
    "name": "AI Field Extractor",
    "description": "Extracts a caller-specified set of fields from unstructured input (email body, meeting transcript, document, etc.) into a flat object. Fields not present in the source are returned as null — the LLM is instructed never to invent values. Returns an object whose keys match the llm.fields input array — access fields directly as {{step.extract.FIELD_NAME}} in recipes. Use this for parsing signatures, pulling deal terms out of emails, or any structured extraction task.",
    "author": "recued-core",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "extraction",
      "parsing"
    ],
    "input": {
      "llm.data": null,
      "llm.fields": null,
      "llm.context": null,
      "llm.model_hint": null,
      "llm.id_field": ""
    },
    "output": {
      "extracted": "dynamic_fields_per_llm_fields_input"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "temperature_zero",
      "dedup_key": [
        "source_record_hash",
        "producer_version_hash"
      ],
      "regen_triggers": [
        "source_change",
        "producer_change",
        "drift_significant",
        "manual"
      ]
    }
  },
  {
    "slug": "core-ai-generate",
    "name": "AI Content Generator",
    "description": "Generates a piece of content from supplied data and a template_type (e.g. 'email', 'meeting_agenda', 'case_study', 'follow_up'). Optional llm.tone (default 'neutral') steers voice. Returns a single 'content' field ready for display or copy-paste. Use this when the recipe needs to draft text grounded in CRM data.",
    "author": "recued-core",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "generation",
      "drafting"
    ],
    "input": {
      "llm.data": null,
      "llm.template_type": null,
      "llm.tone": null,
      "llm.model_hint": null,
      "llm.id_field": ""
    },
    "output": {
      "content": "content"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "accept_noise_floor",
      "dedup_key": [
        "source_record_hash",
        "producer_version_hash",
        "template_hash"
      ],
      "regen_triggers": [
        "source_change",
        "template_change",
        "producer_change",
        "manual"
      ]
    }
  },
  {
    "slug": "core-ai-prompt",
    "name": "AI Custom Prompt",
    "description": "Publishable kernel variant of the uncontracted free-prompt escape hatch (§5 core capability). The recipe supplies a raw llm.system_prompt and llm.prompt; the executor passes them straight through to the configured LLM and returns whatever comes back (parsed as JSON if llm.output_format is 'json', otherwise as plain text). Unlike the bundled `ai-prompt`, this variant carries NO web-search egress: `llm.allow_search` is omitted here and is IGNORED — forced off by the LLM executor for every core- AI slug regardless of caller input — so a published recipe can transform already-gated data but cannot open a new egress path. Prefer ai-classify, ai-score, ai-extract, ai-summarize, ai-sentiment, ai-compare, ai-generate, ai-translate, or ai-rewrite whenever one of them fits the job.",
    "author": "recued-core",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "prompt",
      "freeform",
      "core"
    ],
    "input": {
      "llm.system_prompt": null,
      "llm.prompt": null,
      "llm.instruction_block": null,
      "llm.data_block": null,
      "llm.output_format": null,
      "llm.model_hint": null,
      "llm.allow_search": null
    },
    "output": {
      "result": "result"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "configurable",
      "dedup_key": [
        "source_record_hash",
        "prompt_hash",
        "producer_version_hash"
      ],
      "regen_triggers": [
        "source_change",
        "prompt_change",
        "producer_change",
        "manual"
      ]
    }
  },
  {
    "slug": "core-ai-rewrite",
    "name": "AI Rewriter",
    "description": "Rewrites input text in a specified style (e.g. 'formal', 'friendly', 'concise', 'executive_summary') while preserving the original meaning. Optional llm.instructions add specific constraints like 'keep under 150 words' or 'remove technical jargon'. Use this for email tone adjustment, proposal cleanup, and content polishing.",
    "author": "recued-core",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "rewriting",
      "editing"
    ],
    "input": {
      "llm.data": null,
      "llm.style": null,
      "llm.instructions": null,
      "llm.model_hint": null,
      "llm.id_field": ""
    },
    "output": {
      "rewritten": "rewritten"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "accept_noise_floor",
      "dedup_key": [
        "source_record_hash",
        "producer_version_hash",
        "style_hash"
      ],
      "regen_triggers": [
        "source_change",
        "style_change",
        "producer_change",
        "manual"
      ]
    }
  },
  {
    "slug": "core-ai-score",
    "name": "AI Scorer",
    "description": "Scores input data against a list of criteria on a configurable scale. Returns an overall score (average, one decimal), a per-criterion breakdown with individual scores and short notes, and a 2-3 sentence reasoning. Use this for health scores, risk assessments, fit evaluations, and any task where the end user wants a numeric assessment with an explanation.",
    "author": "recued-core",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "scoring",
      "evaluation"
    ],
    "input": {
      "llm.data": null,
      "llm.criteria": null,
      "llm.scale": null,
      "llm.model_hint": null,
      "llm.id_field": ""
    },
    "output": {
      "score": "score",
      "breakdown": "breakdown",
      "reasoning": "reasoning"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "temperature_zero",
      "dedup_key": [
        "source_record_hash",
        "producer_version_hash"
      ],
      "regen_triggers": [
        "source_change",
        "producer_change",
        "drift_significant",
        "manual"
      ]
    }
  },
  {
    "slug": "core-ai-sentiment",
    "name": "AI Sentiment Analyzer",
    "description": "Classifies the overall sentiment of input text as positive, neutral, or negative, with a numeric score between -1 and 1 and a list of short signal phrases that justified the verdict. Use this on customer emails, support replies, review text, or NPS comments to flag escalations or highlight wins.",
    "author": "recued-core",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "sentiment",
      "analysis"
    ],
    "input": {
      "llm.data": null,
      "llm.model_hint": null,
      "llm.id_field": ""
    },
    "output": {
      "sentiment": "sentiment",
      "score": "score",
      "signals": "signals"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "temperature_zero",
      "dedup_key": [
        "source_record_hash",
        "producer_version_hash"
      ],
      "regen_triggers": [
        "source_change",
        "producer_change",
        "drift_significant",
        "manual"
      ]
    }
  },
  {
    "slug": "core-ai-summarize",
    "name": "AI Summarizer",
    "description": "Produces a short summary (length configurable via llm.max_length, default 200 words) and 3-5 extracted key points from long-form input such as meeting notes, thread transcripts, or support tickets. Optional llm.focus steers the summary toward a specific angle (e.g. 'risks and blockers', 'customer needs').",
    "author": "recued-core",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "summarization",
      "synthesis"
    ],
    "input": {
      "llm.data": null,
      "llm.max_length": null,
      "llm.focus": null,
      "llm.model_hint": null,
      "llm.id_field": ""
    },
    "output": {
      "summary": "summary",
      "key_points": "key_points"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "accept_noise_floor",
      "dedup_key": [
        "source_record_hash",
        "producer_version_hash"
      ],
      "regen_triggers": [
        "source_change",
        "producer_change",
        "manual"
      ]
    }
  },
  {
    "slug": "core-ai-translate",
    "name": "AI Translator",
    "description": "Translates input text into the specified target_language (either a natural name like 'French' or an ISO 639-1 code). Returns the translated text, the detected source language as an ISO 639-1 code, and a confidence score. Use this for inbound localization, cross-border outreach, and multilingual support workflows.",
    "author": "recued-core",
    "kind": "ai",
    "version": 1,
    "category": "ai",
    "risk_tier": "read",
    "tags": [
      "ai",
      "translation",
      "localization"
    ],
    "input": {
      "llm.data": null,
      "llm.target_language": null,
      "llm.model_hint": null,
      "llm.id_field": ""
    },
    "output": {
      "translated": "translated",
      "source_language": "source_language",
      "confidence": "confidence"
    },
    "regen_policy": {
      "input_invariants": [
        "pii_hash_salt"
      ],
      "determinism": "temperature_zero",
      "dedup_key": [
        "source_record_hash",
        "producer_version_hash",
        "target_lang"
      ],
      "regen_triggers": [
        "source_change",
        "lang_change",
        "producer_change",
        "manual"
      ]
    }
  },
  {
    "slug": "core-mail-post",
    "name": "Mail Post Message",
    "description": "Send a single email through an enrolled email connection (Settings → Connections → Email). The connection record points at a send-capable mail account (`data.mail.<name>`) — IMAP+SMTP, gmail-api with the `gmail.send` scope, or microsoft-graph with `Mail.Send`. `body` carries the message text or HTML (toggle via `body_format`); `subject` falls back to '(no subject)' when omitted; `to` overrides the connection's `default_recipient` for one call. Sender ≠ to runtime guard rejects mail-to-self in the `to` list (cc / bcc self deliberately allowed for archival). Symmetric with `slack-post` / `telegram-send` — the user-facing notification-channel surface for email. Returns `message_id` for threading follow-ups.",
    "author": "recued-core",
    "kind": "connection",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "permission": "notification_send",
    "authority_args": [
      "to",
      "subtype"
    ],
    "tags": [
      "email",
      "mail",
      "notify",
      "channel-delivery",
      "action"
    ],
    "input": {
      "connection_kind": "notification",
      "connection": "{{config.email}}",
      "subtype": "email",
      "to": null,
      "subject": null,
      "body": null,
      "body_format": "text"
    },
    "output": {
      "status": "send_status",
      "result.message_id": "message_id",
      "result.sent_at": "sent_at"
    }
  },
  {
    "slug": "core-notification-send",
    "name": "Notification Send",
    "description": "Dispatches a rendered notification through one or more configured output channels (Slack DM, Telegram, email, in-app banner). Omitting `channels` reaches the owner on every channel they have set up, and in-app is always set up (D-312); recipes should set channels only when the user expressed a delivery preference. Channel implementations route via the existing remote-trigger config (Slack/Telegram/email — D-099) and the broadcast bus (in-app — D-121 Phase 6). Generic — alert recipes use this rather than channel-specific ingredients (slack-post, telegram-send, etc.) so channel choice stays in the recipe's config rather than its step graph. Returns delivery results per-channel: `delivered_to[]` for successful channels, `failed[]` for failures. `link_url` (renamed from `url` in the spec to avoid collision with the engine-locked HTTP routing key) carries an optional deep link surfaced alongside the body.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "read",
    "permission": "notification_send",
    "tags": [
      "kernel",
      "notification",
      "alert",
      "action"
    ],
    "input": {
      "channels": null,
      "text": null,
      "title": null,
      "link_url": null
    },
    "output": {
      "delivered_to": "delivered_to",
      "failed": "failed"
    }
  },
  {
    "slug": "core-notification-recipe-callback",
    "name": "MCP Recipe Callback",
    "description": "Queues one bounded, coalescing callback hint for active MCP tokens bound to `destination_contract_id` and explicitly granted `query_tool`. The callback contains `topic`, a flat pointer/settings envelope, and an opaque callback_ref; free-form content, nested data, arrays, credential-like names, and query results are rejected. It is delivered only by a transport that supports unsolicited MCP notifications. The receiving client must call `query_tool` through the ordinary live token, contract, and recipe gates to compute the current answer. No matching destination is a normal skipped result so a sibling Recued notification remains independent.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "permission": "notification_send",
    "tags": [
      "kernel",
      "notification",
      "mcp",
      "callback",
      "action"
    ],
    "input": {
      "destination_contract_id": null,
      "topic": null,
      "query_tool": null,
      "arguments": {},
      "ttl_seconds": 21600
    },
    "output": {
      "queued_to": "queued_to",
      "failed_to": "failed_to",
      "coalesced": "coalesced",
      "skipped_reason": "skipped_reason"
    }
  },
  {
    "slug": "core-slack-post",
    "name": "Slack Post Message",
    "description": "Posts a message to a Slack channel via an enrolled Slack connection (Settings → Connections). Accepts `text` (plain-text body, required), optional `title` (bold heading prefix), and `link_url` (deep-link appended after the body). Use `recipient` to override the connection's default channel for one call. Returns `message_ts` and `channel` for threading follow-ups.",
    "author": "recued-core",
    "kind": "connection",
    "version": 2,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "slack",
      "notify",
      "channel-delivery",
      "action"
    ],
    "input": {
      "connection_kind": "notification",
      "connection": "{{config.slack}}",
      "text": null,
      "title": null,
      "link_url": null,
      "recipient": null
    },
    "output": {
      "status": "send_status",
      "result.ts": "message_ts",
      "result.channel": "channel"
    }
  },
  {
    "slug": "seller-offer-ensure",
    "name": "Ensure Seller Offer",
    "description": "Idempotently establishes a draft in the core-owned Seller offer registry. The offer schema, operation vocabulary, menu, and UI are fixed by core; recipes supply offer content and an optional fulfillment recipe reference. Replays must match the stored definition. This operation cannot activate or edit an offer, and pack, publisher, or version metadata never confers Seller identity or authority.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "seller",
      "offer",
      "registry"
    ],
    "input": {
      "offer_id": null,
      "kind": "document",
      "display_name": null,
      "description": "",
      "pricing_kind": null,
      "amount_minor": null,
      "currency": "",
      "fulfillment_recipe_id": "",
      "fulfillment_config": null
    },
    "output": {
      "result": "result",
      "offer": "offer"
    }
  },
  {
    "slug": "seller-offer-attach-fulfillment",
    "name": "Attach Seller Offer Fulfillment",
    "description": "Attaches one previously unlinked core Seller offer to the exact recipe executing this operation. Core derives the target from engine-stamped recipe provenance and requires that same recipe to have created the offer. The link is one-way and idempotent; another target, another creator, or an unlinked archived offer fails closed. This operation cannot edit offer content, pricing, state, pack, publisher, version, or transaction authority.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "seller",
      "offer",
      "fulfillment",
      "navigation"
    ],
    "input": {
      "offer_id": null
    },
    "output": {
      "result": "result",
      "offer": "offer"
    }
  },
  {
    "slug": "seller-offer-get",
    "name": "Get Seller Offer",
    "description": "Reads one core Seller offer by its stable local offer_id. Pack, publisher, and version are not part of Seller identity.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "seller",
      "offer",
      "registry"
    ],
    "input": {
      "offer_id": null
    },
    "output": {
      "offer": "offer"
    }
  },
  {
    "slug": "seller-offer-list",
    "name": "List Seller Offers",
    "description": "Lists fixed-shape offers from the core Seller registry, optionally filtered by the closed offer kind or owner-managed state.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "seller",
      "offer",
      "registry"
    ],
    "input": {
      "kind": "",
      "state": ""
    },
    "output": {
      "offers": "offers"
    }
  },
  {
    "slug": "seller-order-open",
    "name": "Open Seller Order",
    "description": "Opens one order for one purchase of one offer, and returns the provider correlation to use for the checkout call. Name WHICH offer, never what it costs: the server reads the offer row and snapshots its price, currency, and fulfillment recipe onto the order, so no amount can be supplied here and a later offer edit cannot change what a customer already agreed to pay. Deterministic in (offer_id, origin_ref), so a replay converges on the same order instead of minting a second one for the same purchase. An unpriced offer opens into the pricing phase, awaiting an owner quote. Returns both the internal order_key and the unguessable order_handle, which is the only order id a visitor may ever be shown. When the order sells tier access, pass the tier's entitlement_key (read it with seller-tier-get; the key itself, never a tier row id): it is snapshotted onto the order at open, and fulfilment issues access from the ORDER's snapshot, so a later configuration change cannot alter what this order sold. Reopening an existing order under a different entitlement_key is refused.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "seller",
      "order",
      "commerce"
    ],
    "input": {
      "offer_id": null,
      "origin_kind": null,
      "origin_ref": null,
      "customer_id": "",
      "entitlement_key": ""
    },
    "output": {
      "result": "result",
      "order": "order",
      "correlation": "correlation"
    }
  },
  {
    "slug": "seller-order-get",
    "name": "Get Seller Order",
    "description": "Reads one order by its internal order_key, or by its public order_handle. Supply exactly one.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "seller",
      "order",
      "commerce"
    ],
    "input": {
      "order_key": "",
      "order_handle": ""
    },
    "output": {
      "order": "order"
    }
  },
  {
    "slug": "seller-order-list",
    "name": "List Seller Orders",
    "description": "Lists orders, optionally filtered by offer, phase, or origin.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "seller",
      "order",
      "commerce"
    ],
    "input": {
      "offer_id": "",
      "phase": "",
      "origin_kind": "",
      "origin_ref": "",
      "limit": 0
    },
    "output": {
      "orders": "orders"
    }
  },
  {
    "slug": "seller-tier-get",
    "name": "Get Seller Tier",
    "description": "Reads one seller tier by the same (lifecycle_source, door_id, entitlement_key) triple that customer-access-issue consumes, so a flow reads exactly the tier it is about to open an order for or issue access against. Returns the tier's public terms only: entitlement_key, display_name, lifecycle_source, external_entitlement_id, pass_duration_seconds, and active. The template contract behind the tier is resolved server-side at issue time and is never returned, so no recipe can read or name the tools and scopes a tier grants. There is deliberately no tier row id anywhere in this family — the entitlement_key IS the tier's identity here, and it survives a re-synchronization while row ids do not. Returns tier: null when no tier matches the triple.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "seller",
      "tier",
      "commerce"
    ],
    "input": {
      "lifecycle_source": null,
      "door_id": null,
      "entitlement_key": null
    },
    "output": {
      "tier": "tier"
    }
  },
  {
    "slug": "seller-tier-list",
    "name": "List Seller Tiers",
    "description": "Lists seller tiers, optionally filtered by door_id, lifecycle_source, or active. Each row carries the same public terms as seller-tier-get — entitlement_key, display_name, lifecycle_source, external_entitlement_id, pass_duration_seconds, active — and the same projection: no template contract, no row ids. Omit active to list both active and inactive tiers.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "seller",
      "tier",
      "commerce"
    ],
    "input": {
      "door_id": "",
      "lifecycle_source": "",
      "active": false
    },
    "output": {
      "tiers": "tiers"
    }
  },
  {
    "slug": "seller-order-quote",
    "name": "Quote Seller Order",
    "description": "Pins a total onto an order that has not been paid for yet — the owner-priced leg of a quote request. Only a draft or pricing order can be quoted; once a customer has seen a total, it is fixed. Currency is normalized, so usd and USD can never read as two currencies.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "seller",
      "order",
      "commerce"
    ],
    "input": {
      "order_key": null,
      "expected_revision": null,
      "amount_minor": null,
      "currency": null
    },
    "output": {
      "result": "result",
      "order": "order"
    }
  },
  {
    "slug": "seller-order-attach-payment",
    "name": "Attach Order Payment",
    "description": "Binds the provider checkout session created for this order and moves it to awaiting_payment. Call the provider with the idempotency key returned by seller-order-open, never one you compose yourself. Re-attaching the SAME session id converges silently, which is what makes a crash between the provider call and this bind safe to retry. Attaching a DIFFERENT session id is refused: it means the idempotency key did not hold and a second checkout session now exists, which is a double charge.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "seller",
      "order",
      "commerce"
    ],
    "input": {
      "order_key": null,
      "expected_revision": null,
      "provider": null,
      "provider_session_id": null,
      "checkout_url": "",
      "expires_at": 0
    },
    "output": {
      "result": "result",
      "order": "order"
    }
  },
  {
    "slug": "seller-order-confirm-payment",
    "name": "Confirm Order Payment",
    "description": "The ONLY way an order can reach the paid phase. Supply what the provider reported; the server re-derives this order's correlation and compares it, so evidence from another order's session is refused, a session this order never attached is refused, a status other than paid is refused, and a total other than the server-computed amount is refused. Read the provider's own source of truth before calling this — it is what authorizes fulfilment.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "seller",
      "order",
      "commerce"
    ],
    "input": {
      "order_key": null,
      "expected_revision": null,
      "evidence": null
    },
    "output": {
      "result": "result",
      "order": "order"
    }
  },
  {
    "slug": "seller-order-confirm-renewal-payment",
    "name": "Confirm Order Renewal Payment",
    "description": "The ONLY way an order keyed on a provider invoice can reach the paid phase — the D-196 renewal leg, one order per billing period. Supply what the provider reported for the PAID renewal invoice; the server re-derives the correlation from its own rows and refuses anything the evidence merely asserts: the evidence invoice must be the very invoice this order is keyed on, the acquisition order recovered from the provider-read subscription metadata must exist and must sell the same offer with the same entitlement snapshot, the status must be paid, and the collected amount must equal the server-computed order total. A session-keyed order is refused here — it confirms through seller-order-confirm-payment, whose session correlation it can actually satisfy. Read the provider's own source of truth before calling this; never pass event snapshot fields.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "seller",
      "order",
      "commerce"
    ],
    "input": {
      "order_key": null,
      "expected_revision": null,
      "evidence": null
    },
    "output": {
      "result": "result",
      "order": "order"
    }
  },
  {
    "slug": "seller-order-confirm-refund",
    "name": "Confirm Order Refund",
    "description": "The ONLY way an order can reach the refunded phase. Supply what the provider reported for the payment this order recorded; evidence naming a different payment, or a refund that did not succeed, is refused.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "seller",
      "order",
      "commerce"
    ],
    "input": {
      "order_key": null,
      "expected_revision": null,
      "evidence": null
    },
    "output": {
      "result": "result",
      "order": "order"
    }
  },
  {
    "slug": "seller-order-attach-artifact",
    "name": "Attach Order Artifact",
    "description": "Pins the immutable fulfilment output the customer paid for, by reference and content hash. Core re-reads the referenced bytes through the data.file boundary and refuses the call unless they actually hash to the submitted SHA-256: a data.file record id does not determine its bytes, so a pin taken on the caller's word would prove only that the caller was self-consistent. The hash you submit is your assertion of WHICH bytes you mean, and core proves the assertion true before storing it. Pinning is then one-way — an order that already pins an artifact refuses a different one. Together these close both swaps: re-pinning a different artifact, and repointing the record id under an artifact already approved.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "seller",
      "order",
      "commerce"
    ],
    "input": {
      "order_key": null,
      "expected_revision": null,
      "artifact_ref": null,
      "artifact_hash": null
    },
    "output": {
      "result": "result",
      "order": "order"
    }
  },
  {
    "slug": "seller-order-transition",
    "name": "Transition Seller Order",
    "description": "Moves an order along its lifecycle: fulfilling, approved, delivering, complete, cancelled, expired, needs_owner, ambiguous, failed. It CANNOT reach paid or refunded — those assert that money moved and are writable only by seller-order-confirm-payment and seller-order-confirm-refund, which verify provider evidence. Name the order by its internal order_key or by its public order_handle, exactly one. Guarded by expected_revision, so a decision made on a stale order is never applied to a current one.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "seller",
      "order",
      "commerce"
    ],
    "input": {
      "order_key": "",
      "order_handle": "",
      "expected_revision": null,
      "next_phase": null,
      "error_code": ""
    },
    "output": {
      "result": "result",
      "order": "order"
    }
  },
  {
    "slug": "seller-order-link-customer",
    "name": "Link Order Customer",
    "description": "Binds a paid order to the seller customer its fulfilment issued access to. An order opened at checkout has no customer yet — the customer row is minted by Issue Customer Access once the payment is evidence-backed — so this closes the money-to-access edge afterwards. One-way: re-linking the same customer is a no-op so a replayed fulfilment cannot fail, while re-pointing at a different customer refuses.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "seller",
      "order",
      "commerce",
      "customer-access"
    ],
    "input": {
      "order_key": null,
      "expected_revision": null,
      "customer_id": null
    },
    "output": {
      "result": "result",
      "order": "order"
    }
  },
  {
    "slug": "seller-order-link-work-entity",
    "name": "Link Order Work Entity",
    "description": "Optionally links this order's money lifecycle to an obligation lifecycle — a task, or a commitment for anything with a time. Whether a flow produces an order, a commitment, or both linked is a decision for the recipe; core provides the link and privileges none of the three. One-way: an order already linked refuses a different entity.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "seller",
      "order",
      "commerce"
    ],
    "input": {
      "order_key": null,
      "expected_revision": null,
      "work_entity_kind": null,
      "work_entity_id": null
    },
    "output": {
      "result": "result",
      "order": "order"
    }
  },
  {
    "slug": "customer-access-issue",
    "name": "Issue Customer Access",
    "description": "Issues or extends seller-customer access for a source-qualified customer. On first issue, stamps a customer-instance contract from the configured seller tier template, mints a bound inbound token, and returns only a short-lived one-time claim capability. Newly created provider customers attempt claim delivery through the configured mail sender and return the post-commit outcome. Each purchase has its own access: name the subscription with external_subscription_id, or for a one-time pass (lifecycle_source manual) the paid order with order_key. The paid order that started a subscription may be named with order_key beside external_subscription_id, and is linked to the customer in the same write. A subscription that has no access yet gets a new one with a new token, even for a buyer who had access before. A pass paid for again adds its full length to the open access of the same package and is linked to its order, so running it again for that order adds nothing; it returns a new claim only when the last link was never opened. Replays for the same purchase extend access without minting another token or sending another claim. Closed access is never reopened.",
    "author": "recued",
    "kind": "storage",
    "version": 2,
    "min_version": 2,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "seller",
      "customer-access",
      "contract",
      "claim-delivery"
    ],
    "input": {
      "lifecycle_source": null,
      "door_id": null,
      "source_customer_id": null,
      "entitlement_key": null,
      "email": "",
      "period_end": null,
      "source_status": "",
      "external_subscription_id": "",
      "order_key": ""
    },
    "output": {
      "result": "result",
      "customer": "customer",
      "claim": "claim",
      "claim_email_delivery": "claim_email_delivery"
    }
  },
  {
    "slug": "customer-access-extend",
    "name": "Extend Customer Access",
    "description": "Extends an existing seller customer by customer_id or by lifecycle_source, source_customer_id, and door_id. Updates period, source status, and optional email metadata without changing the customer's tier or token. A buyer can hold one access per subscription: name it with external_subscription_id.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "seller",
      "customer-access",
      "contract"
    ],
    "input": {
      "customer_id": "",
      "lifecycle_source": "",
      "door_id": "",
      "source_customer_id": "",
      "external_subscription_id": "",
      "period_end": null,
      "source_status": "",
      "email": ""
    },
    "output": {
      "customer": "customer"
    }
  },
  {
    "slug": "customer-access-swap-tier",
    "name": "Swap Customer Tier",
    "description": "Swaps an existing seller customer to another entitlement tier on the same source and door. Restamps the customer's contract grants from the target tier template while preserving the customer identity and token binding. A buyer can hold one access per subscription: name it with external_subscription_id.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "seller",
      "customer-access",
      "contract"
    ],
    "input": {
      "customer_id": "",
      "lifecycle_source": "",
      "door_id": "",
      "source_customer_id": "",
      "external_subscription_id": "",
      "entitlement_key": null,
      "period_end": null,
      "source_status": ""
    },
    "output": {
      "customer": "customer"
    }
  },
  {
    "slug": "customer-access-close",
    "name": "Close Customer Access",
    "description": "Closes a seller customer by customer_id or by lifecycle_source, source_customer_id, and door_id. Revokes the bound inbound MCP token, revokes the customer-instance contract, and marks the customer closed with a supported close reason. A buyer can hold one access per subscription: name it with external_subscription_id. Without it, closing is refused for a buyer who has had more than one. For a one-time pass whose money went back, give order_key instead, the order that paid for it: the access it gave is closed, unless the buyer may still have time on it from another pass or from the owner. Then nothing changes and the customer comes back with an access_state that is not closed.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "seller",
      "customer-access",
      "contract",
      "mcp-token"
    ],
    "input": {
      "customer_id": "",
      "lifecycle_source": "",
      "door_id": "",
      "source_customer_id": "",
      "external_subscription_id": "",
      "order_key": "",
      "reason": null,
      "source_status": ""
    },
    "output": {
      "customer": "customer"
    }
  },
  {
    "slug": "file-put-ref",
    "name": "Write a file into a record you named",
    "description": "Write one data.file record's bytes into a record on a named file instance, server-side. `ref` takes EITHER a CAS record-id string OR a run-scoped temp file_ref object — a cli op's shape:'ref' output defaults to temp, so demanding a string rejected the convert-then-keep path outright. Closes the knot that a CAS id is content-derived — so a recipe cannot name its own file in advance — while the only writer for a named {slug, path} record is file-write, which takes body_b64 and therefore round-trips a large file through recipe step state. This gives a stable name AND memory-safe bytes: the content moves inside the server and never enters an op-step value. Pair with file-stat, which reports {exists, modified_at_ms} and treats a missing record as exists:false rather than an error, to decide whether to refill it. Requires the write capability on the destination instance — naming a file does not grant writing to it. Creates the record when absent, overwrites in place when present.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "mcp_exposed": false,
    "risk_tier": "write",
    "tags": [
      "kernel",
      "file",
      "write",
      "warehouse",
      "artifact"
    ],
    "input": {
      "slug": null,
      "path": null,
      "ref": null,
      "mime": null
    },
    "output": {
      "ok": "ok",
      "bytes_written": "bytes_written",
      "slug": "slug",
      "path": "path"
    }
  },
  {
    "slug": "file-folders",
    "name": "List the folders a file can be saved into",
    "description": "The owner's connected folders (file instances), each with `folder` (its name, which file-save-to-folder takes), `adapter` (fs for a folder on this machine), `root_name` (a folder on this machine's own name on disk), `writable` (whether a file can be saved into it now), `subfolders` (the folders inside it, as paths from it: at most 50, those nearest the top first) and `inside` (the same as one line, with how many more there are). An empty folder is known only in a folder on this machine; elsewhere a path names it, and a save creates it.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "mcp_exposed": false,
    "risk_tier": "read",
    "tags": [
      "kernel",
      "file",
      "folder",
      "warehouse"
    ],
    "input": {},
    "output": {
      "folders": "folders"
    }
  },
  {
    "slug": "file-save-to-folder",
    "name": "Save a stored file into a folder",
    "description": "Save one stored file, by its record id (an emailed attachment's, as a chat turn lists it), into the folder the owner named. `folder` is said the way the owner says it: a connected folder's name, a folder inside one by its own name (Receipts), or a path from a connected folder (documents/Receipts/2026), which is created when it is not there yet. `name` is the file name to save as, without a folder; it defaults to the file's own name. Never saves over another file: a taken name gets a number (scan (2).pdf). A folder name that fits more than one folder, or none, saves nothing and says which folders there are. Requires the write capability on the destination folder.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "mcp_exposed": false,
    "risk_tier": "write",
    "tags": [
      "kernel",
      "file",
      "folder",
      "write",
      "warehouse"
    ],
    "input": {
      "file_id": null,
      "folder": null,
      "name": null
    },
    "output": {
      "ok": "ok",
      "folder": "folder",
      "path": "path",
      "name": "name",
      "renamed": "renamed",
      "bytes_written": "bytes_written",
      "message": "message"
    }
  },
  {
    "slug": "csv-columns",
    "name": "Read a stored CSV's column names",
    "description": "Return the header row of one stored CSV, in order. Cheap enough to run before a search, which is how 'no such column' stays distinguishable from 'no such record' — and it is what lets a recipe name the columns that DO exist when the one asked for does not.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "mcp_exposed": true,
    "risk_tier": "read",
    "tags": [
      "kernel",
      "file",
      "csv",
      "read",
      "warehouse"
    ],
    "input": {
      "record_id": null,
      "slug": null,
      "path": null,
      "delimiter": null
    },
    "output": {
      "columns": "columns"
    }
  },
  {
    "slug": "csv-stats",
    "name": "Summarise a stored CSV",
    "description": "Per-column statistics for one stored CSV: row count, and for each column how many cells are filled or empty, the longest value, the distinct-value count, and — only when EVERY non-empty cell parses as a finite number — min, max, sum and mean. One stray non-number makes a column non-numeric and those fields null, because a mean over most of a column reads as a mean over the column. An empty cell is never treated as a zero (Number('') is 0, which would drag a mean down with values that were never there). Distinct counting is capped and unique_capped says so, since a capped count read as an exact one is a quiet lie. Returns a VALUE, not a file: every field is a scalar, so the result cannot grow with the sheet.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "mcp_exposed": true,
    "risk_tier": "read",
    "tags": [
      "kernel",
      "file",
      "csv",
      "stats",
      "read",
      "warehouse"
    ],
    "input": {
      "record_id": null,
      "slug": null,
      "path": null,
      "delimiter": null
    },
    "output": {
      "rows": "rows",
      "columns": "columns"
    }
  },
  {
    "slug": "csv-inspect",
    "name": "Inspect a CSV file",
    "description": "Inspect a stored file_ref: UTF-8 CSV headers, row count, empty-cell counts and a bounded preview. source is required; delimiter defaults to comma; preview_rows is 0..20 (default 5). Strict headers and rectangular rows; up to 32 MiB, 250000 rows, 256 columns and 2000000 cells. No write. Use the CSV Toolkit recipes for individual operations.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "mcp_exposed": false,
    "risk_tier": "read",
    "tags": [
      "kernel",
      "file",
      "csv",
      "table"
    ],
    "input": {
      "source": null,
      "delimiter": null,
      "preview_rows": null
    },
    "output": {
      "source": "source",
      "columns": "columns",
      "rows": "rows",
      "preview": "preview",
      "preview_truncated": "preview_truncated",
      "empty_cells": "empty_cells"
    }
  },
  {
    "slug": "csv-transform",
    "name": "Transform CSV files into a new file",
    "description": "Apply an explicit operation to stored CSV files, save a new CSV and return file_ref, counts, bounded preview and source hashes. Original files remain unchanged. Prefer the individual CSV Toolkit recipes for argument documentation. Reconcile takes sources [{file_ref,membership_column,delimiter?}], keys and optional retained columns. The other operations take source (stored file_ref). operation=filter: conditions [{column,operator,value,comparison}], match=all|any; project: columns, names; concat: other_source, schema=strict|union; join: other_source, left_keys, right_keys, join_type=inner|left|full, duplicates=error|all, right_prefix; diff: other_source, keys, compare_columns; aggregate: group_by, aggregations [{op:count|sum|avg|min|max,column,as}], empty_numeric=error|skip, average_scale=0..12. delimiter and other_delimiter default comma. Exact text keys; blank join keys never match. Decimals require explicit comparison=decimal and plain decimal text. Strict UTF-8 input, 32 MiB per file, 250000 rows, 256 columns, 2000000 cells; fail before saving on errors or limits. Output uses comma delimiters.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "mcp_exposed": false,
    "risk_tier": "write",
    "tags": [
      "kernel",
      "file",
      "csv",
      "table"
    ],
    "input": {
      "source": null,
      "delimiter": null,
      "operation": null,
      "sources": null,
      "other_source": null,
      "other_delimiter": null,
      "conditions": null,
      "match": null,
      "columns": null,
      "names": null,
      "schema": null,
      "left_keys": null,
      "right_keys": null,
      "join_type": null,
      "duplicates": null,
      "right_prefix": null,
      "keys": null,
      "compare_columns": null,
      "group_by": null,
      "aggregations": null,
      "empty_numeric": null,
      "average_scale": null
    },
    "output": {
      "operation": "operation",
      "file_ref": "file_ref",
      "record_id": "record_id",
      "filename": "filename",
      "mime_type": "mime_type",
      "content_hash": "content_hash",
      "sha256": "sha256",
      "size_bytes": "size_bytes",
      "generated_at": "generated_at",
      "bytes": "bytes",
      "sources": "sources",
      "columns": "columns",
      "rows": "rows",
      "preview": "preview",
      "preview_truncated": "preview_truncated",
      "counts": "counts",
      "notes": "notes"
    }
  },
  {
    "slug": "csv-filter",
    "name": "Save matching CSV rows as a new file",
    "description": "Save the rows of one stored CSV whose named column matches as a NEW data.file record, and return its file_ref. This writes: every run stores another record. To read the matching rows without saving anything, use csv-rows. The source bytes never enter recipe step state: reading a sheet to search it with data-file-read holds the base64, the decoded text AND the parsed rows for the rest of the run, which is what makes a large sheet unsearchable that way. Parsing is the same code csv_parse uses, so a file reads identically through either. Returns column_found separately from matched — zero rows because the column is missing and zero rows because nothing matched are the same count and completely different facts, and over a customer list conflating them answers 'no such customer' about a spelling mistake. No file_ref is returned when the column is absent, because a parseable empty file would be indistinguishable from a real miss. mode is 'contains' (default) or 'equal'; every cell is text, so contains matches numbers too.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "mcp_exposed": true,
    "risk_tier": "write",
    "tags": [
      "kernel",
      "file",
      "csv",
      "filter",
      "write",
      "warehouse"
    ],
    "input": {
      "record_id": null,
      "slug": null,
      "path": null,
      "column": null,
      "match": null,
      "mode": null,
      "ignore_case": null,
      "delimiter": null
    },
    "output": {
      "file_ref": "file_ref",
      "matched": "matched",
      "scanned": "scanned",
      "column_found": "column_found",
      "columns": "columns"
    }
  },
  {
    "slug": "csv-rows",
    "name": "Search a stored CSV",
    "description": "Return the rows of one stored CSV whose named column matches, keyed by the header row, and save nothing. At most limit rows come back (default 100, at most 1000); matched counts every match and truncated says whether rows were left out. To keep the full match set as a file instead, use csv-filter, which saves one. The source bytes never enter recipe step state, only the rows returned. Parsing is the same code csv_parse uses, and the rows are exactly what csv_parse gives for a file holding only those rows. Returns column_found separately from matched: zero rows because the column is missing and zero rows because nothing matched are the same count and completely different facts. mode is 'contains' (default) or 'equal'; every cell is text, so contains matches numbers too.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "mcp_exposed": true,
    "risk_tier": "read",
    "tags": [
      "kernel",
      "file",
      "csv",
      "search",
      "read",
      "warehouse"
    ],
    "input": {
      "record_id": null,
      "slug": null,
      "path": null,
      "column": null,
      "match": null,
      "mode": null,
      "ignore_case": null,
      "delimiter": null,
      "limit": null
    },
    "output": {
      "rows": "rows",
      "matched": "matched",
      "scanned": "scanned",
      "truncated": "truncated",
      "column_found": "column_found",
      "columns": "columns"
    }
  },
  {
    "slug": "ics-read",
    "name": "Read a stored calendar file",
    "description": "Read one stored iCalendar file (a data.file.received record — an emailed invite, a guest's answer, a cancellation, a published event) by record_id, and save nothing. Returns found (false for a file that is not a calendar, with nothing read), method (request, cancel, reply, publish, add, refresh, counter, declinecounter, other, or none for a plain calendar file), event (the series or single event, not one moved occurrence), events, event_count, truncated and problems. Each event has uid, recurrence_id, sequence, status, summary, location, description, url, all_day, start and end (ISO), start_ms and end_ms, start_date and end_date (all-day only; the end is the day after the last), when (the time in the owner's zone, in words — use it rather than formatting start, which a recipe's date transforms read on the server's clock), time_zone, time_basis, recurring, rrule, organizer {email, name}, attendees [{email, name, status, role, rsvp, kind}], attendee_count, you {role: organizer|attendee|none, email, status, rsvp} and others_count (people other than the organizer and you; rooms and resources not counted). Times are read in the zone's own rules from the file (Outlook's Windows zone names included), else its IANA name; a floating time in the owner's zone. A zone nothing can read leaves start and end null with a problem — never a guessed hour. The owner is known by every connected mailbox's address, plus any in addresses. Reads file content, so it is gated under the data.file scope like data-file-read.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "mcp_exposed": true,
    "risk_tier": "read",
    "tags": [
      "kernel",
      "file",
      "calendar",
      "invite",
      "read",
      "warehouse"
    ],
    "input": {
      "record_id": null,
      "addresses": null
    },
    "output": {
      "found": "found",
      "record_id": "record_id",
      "filename": "filename",
      "method": "method",
      "event": "event",
      "events": "events",
      "event_count": "event_count",
      "truncated": "truncated",
      "problems": "problems"
    }
  },
  {
    "slug": "data-file-read",
    "name": "Read inbound file content",
    "description": "Read one inbound data.file.received record by record_id through the Gateway-gated content boundary. The handler re-reads the CAS blob and verifies its bytes against the content-addressed blob_hash. By default it returns base64-encoded bytes plus mime_type, filename, size_bytes, and blob_hash. With metadata_only=true, the kernel strips bytes_b64 before the result enters recipe step state while still requiring the verified blob read; this is the D-200 exact-artifact approval probe.",
    "author": "recued",
    "kind": "storage",
    "version": 2,
    "category": "data",
    "mcp_exposed": true,
    "risk_tier": "read",
    "tags": [
      "kernel",
      "file",
      "warehouse",
      "read",
      "content"
    ],
    "input": {
      "record_id": null,
      "metadata_only": null
    },
    "output": {
      "record_id": "record_id",
      "bytes_b64": "bytes_b64",
      "mime_type": "mime_type",
      "filename": "filename",
      "size_bytes": "size_bytes",
      "blob_hash": "blob_hash"
    }
  },
  {
    "slug": "dom-read",
    "name": "DOM Read",
    "description": "Kernel backing ingredient for the Tier-K `core.dom.read` op. Given a `target` URL pattern + a CSS `selector` (both op args), reads what the matched element shows on the page actuated by the paired Browser Bridge and returns it as `{ text }` (null when no element matches): a form field's value (a list's chosen options, one per line; `true`/`false` for a checkbox or radio button), else its text. A password, hidden, sign-in code or payment card field is never read: the step fails NOT_AUTHORIZED. No per-tool manifest selector map — the Bridge is the uniform DOM executor and the selector/target ride as op args. Extension-actuated: SERVER_NOT_REACHABLE without a paired Bridge. read-tier (no DOM mutation).",
    "author": "recued",
    "kind": "dom",
    "surface_kind": "reading",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "dom",
      "core.dom",
      "extension",
      "read"
    ],
    "input": {
      "bridge_id": null,
      "target": null,
      "selector": null
    },
    "output": {
      "text": "text"
    }
  },
  {
    "slug": "dom-write",
    "name": "DOM Write",
    "description": "Kernel backing ingredient for the Tier-K `core.dom.write` op. Given a `target` URL pattern, a `value`, and the element — a CSS `selector`, or `page` (the handle `core.dom.inspect` answered) with a `ref` (or `selector`) on that page, which binds the write to it (D-335) — types the value into the element on the page actuated by the paired Browser Bridge — an input or textarea (focused, and set through its own value setter, so a React-built form hears it), a list (the option whose value or text matches), a checkbox or radio button (`true`/`false`), or a rich-text editor — and fails DOM_WRITE_FAILED when the element does not end up holding it; an optional `submit_selector` presses Enter on a second element afterward (e.g. submit a web-chat prompt). With `pick` (D-335 slice N, a page handle only), it then picks the field's suggestion whose text that is, as a person clicks one in the list that shows as they type, and checks the field took it, answering `picked` and the page the tab shows; none or several matching fail DOM_WRITE_FAILED listing the suggestions. Returns `{ written, fields, failed }` (or `{ writes, clicked }` when a submit fires). No per-tool manifest selector map — the Bridge is the uniform DOM executor and the selector/target/value ride as op args. Extension-actuated: SERVER_NOT_REACHABLE without a paired Bridge. write-tier: a DOM mutation, approval-gated. D-335 slice T: called with a `page`, the answer also says what changed on that page (`changes`): the page is read again, and the lines new since its last read come with their numbers and refs (a `from` at one reads on there), with those that went, or it says nothing changed; a page it loaded, or one never read, answers its first lines. A run reviewed before it starts gets none. D-335 slice Y: with `page`, the field can be named instead by its `text`, its label, placeholder or name as an inspection names it (Search Wikipedia), with `role` (text field, list, checkbox) when several share it: it is found on the page's latest read, or on a read made then, and none or several matching fail DOM_SELECTOR_NOT_FOUND naming the nearest.",
    "author": "recued",
    "kind": "dom",
    "surface_kind": "authoring",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "dom",
      "core.dom",
      "extension",
      "write"
    ],
    "input": {
      "bridge_id": null,
      "target": null,
      "selector": null,
      "page": null,
      "ref": null,
      "value": null,
      "submit_selector": null,
      "pick": null,
      "text": null,
      "role": null
    },
    "output": {
      "written": "written",
      "changes": "changes"
    }
  },
  {
    "slug": "dom-inspect",
    "name": "DOM Inspect",
    "description": "Kernel backing ingredient for the Tier-K `core.dom.inspect` op (D-335). Given a `target` URL pattern (op arg), reads the page open in the paired Browser Bridge as cleaned HTML: no styles, scripts, frames, SVG drawing data, comments or hidden elements; a closed list of attributes, at most three readable class names per element, and each form field's current value (a password, hidden, sign-in code or payment card field comes back without its value). Every element a person can act on carries `ref=\"eN\"`. To read one region instead, pass `selector`, or `page` (the handle an earlier inspect returned) with a `ref` from that page. Returns `{ page, url, title, html, truncated }`: at most 40,000 characters, cut at an element boundary, with `truncated: true` when the page did not fit. With `form: \"outline\"` it returns `{ page, url, title, outline, truncated }` instead (D-335 slice O): the same read as one line per block of text, cut at 100 characters, with what a person can act on as `[label](eN)` and `…(bN)` where a line is cut (at its end), or where only a picture's description in it is; the server keeps the read, so `block` (such as `b12`) returns `{ page, url, title, block, text }`, that line in full, and `find` returns `{ page, url, title, find, matches, lines, truncated }`, every line holding that text (ignoring case), both without reading the page again. Since D-335 slice P the outline is of the whole page, as much as the Bridge carries in one answer (the server names the size; a Bridge before 0.0.8 reads 40,000 characters), answered in parts: the `outline` holds the first and `next` the line to pass as `from` for the one after. With `form: \"text\"` (D-335 slice Q) the same read answers as the page's `text`: each line in full, links as their words, no fields or buttons, only the page's main content when it marks one, in parts on the same line numbers. `find` and `from` read the page again once what was kept is 15 seconds old or an action on the page came after it. D-335 slice V: `chars` (at most 60,000) sizes one part of the outline or the text, for a recipe that sends it on to a model of its own (Ask a web page). An exact frame_path, given with the parent page handle, returns the unique current embedded document as { page, url, frame_path }. The surrounding site is read with the ordinary grants for that site. A ref from a page that has since navigated or reloaded fails DOM_SELECTOR_NOT_FOUND: inspect again.",
    "author": "recued",
    "kind": "dom",
    "surface_kind": "reading",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "dom",
      "core.dom",
      "extension",
      "read"
    ],
    "input": {
      "bridge_id": null,
      "target": null,
      "page": null,
      "frame_path": null,
      "ref": null,
      "selector": null,
      "form": null,
      "block": null,
      "find": null,
      "from": null,
      "chars": null
    },
    "output": {
      "page": "page",
      "url": "url",
      "title": "title",
      "html": "html",
      "outline": "outline",
      "block": "block",
      "text": "text",
      "find": "find",
      "matches": "matches",
      "lines": "lines",
      "next": "next",
      "transcript": "transcript",
      "truncated": "truncated"
    }
  },
  {
    "slug": "dom-click",
    "name": "DOM Click",
    "description": "Kernel backing ingredient for the Tier-K `core.dom.click` op (D-335). Given a `target` URL pattern and the element — a CSS `selector`, or `page` (the handle `core.dom.inspect` answered) with a `ref` (or `selector`) on that page, which binds the click to it — clicks the element on the page actuated by the paired Browser Bridge, the way a person would: scrolled into view and pressed at its centre, with the pointer and mouse events, the focus and the click a person's click sends. A disabled element, or one something else on the page covers (a dialog, a banner), fails DOM_WRITE_FAILED with the reason and nothing is clicked. Returns `{ clicked: 1 }` once the click is dispatched; what the page does with it is the page's. A page or ref that has gone since it was inspected fails DOM_SELECTOR_NOT_FOUND and nothing is clicked; a click whose answer the page took with it (a navigation) fails ACTION_DELIVERY_UNCERTAIN. write-tier: approval-gated, and a click cannot be undone. D-335 slice U: with `key` (a page and a ref or selector), presses that key in the element instead of clicking it: Enter, Escape, Tab, Space, Backspace, Delete, the arrows, Home, End, PageUp, PageDown, F1 to F12, a letter, a digit or one of / . , - = ; ' [ ] \\ `, after any of Control, Meta, Alt and Shift joined with + (Control+Enter); what the browser does for the key is done too (Enter sends a field's form or activates a button or link, Space activates a button or a checkbox, Escape closes an open dialog, Tab moves the focus). Answers `{ pressed, page, url, title, moved, sent }` as a click answers. Needs Browser Bridge 0.0.8; an older one fails ROLE_RESTRICTION, saying to update it, and clicks nothing. Not in a run reviewed before it starts. D-335 slice T: called with a `page`, the answer also says what changed on that page (`changes`): the page is read again, and the lines new since its last read come with their numbers and refs (a `from` at one reads on there), with those that went, or it says nothing changed; a page it loaded, or one never read, answers its first lines. A run reviewed before it starts gets none. D-335 slice Y: with `page`, the element can be named instead by its `text`, what it shows or is called on that page as an inspection names it (Sign in, Search Wikipedia), with `role` (button, link, checkbox, tab, menu item) when several share it: it is found on the page's latest read, or on a read made then, and none or several matching fail DOM_SELECTOR_NOT_FOUND naming the nearest.",
    "author": "recued",
    "kind": "dom",
    "surface_kind": "authoring",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "dom",
      "core.dom",
      "extension",
      "write"
    ],
    "input": {
      "bridge_id": null,
      "target": null,
      "page": null,
      "ref": null,
      "selector": null,
      "key": null,
      "text": null,
      "role": null
    },
    "output": {
      "clicked": "clicked",
      "changes": "changes",
      "pressed": "pressed"
    }
  },
  {
    "slug": "dom-act",
    "name": "DOM Act",
    "description": "Kernel backing ingredient for the Tier-K `core.dom.act` op (D-335 slice J). Given a `target` URL pattern, a `page` (the handle `core.dom.inspect` answered) and `steps` (at most 20, `browser-act.ts`), does each step on that page in order through the paired Browser Bridge, approved once for all of them: `type` (a value into a field by ref or selector, a list taking an option and a checkbox true or false; with `submit`, then sends its form in the same script; with `pick`, then picks the field's suggestion with that text, as a person clicks one in the list that shows as they type, and checks the field took it), `click`, `submit` (sends the form the element is in, as Enter would) and `wait` (a pause, or until a selector shows or goes). Recued checks every step: a typed value must be in its field, a step whose page then shows a CAPTCHA nobody has solved stops the sequence, and a sent form (or a click on a form's send button) must load a page or change the address within 5 seconds unless the step's `success_when` says what to look for instead (`page_changes`, `url_includes`, `shows`, `gone`, `text`, within `seconds`), and an error message a click or a send leads to stops the sequence, quoted. A step's `fail_when` (`shows`, `text`, `url_includes`) is watched for while it waits; whichever holds first decides. Stops at the first step that fails or whose check does not hold, with DOM_CHECK_FAILED or the step's own error, saying how far it got and where the tab is. Returns `{ done, of, steps, page, url, title }`, the page the tab shows at the end, with no page while it is still loading. write-tier: approval-gated, the ask naming every step as the page shows it; a click or a send cannot be undone. D-335 slice T: called with a `page`, the answer also says what changed on that page (`changes`): the page is read again, and the lines new since its last read come with their numbers and refs (a `from` at one reads on there), with those that went, or it says nothing changed; a page it loaded, or one never read, answers its first lines. A run reviewed before it starts gets none. D-335 slice X: a step may name its tab, `page` (a handle) or `url` (an address: the tab showing it, else a new tab opened for it), and a step naming neither runs on the tab of the step before; `page` may then be left out. Steps that read (`read`: the page as an outline, or with `form: \"text\"` its text, with `find`, `from` or `chars`, as `core.dom.inspect` answers it), scroll (`to`, `screen`), wait for an address (`wait` with `url_includes`) and, with Bridge 0.0.8, go to an address (`go`), `back`, `reload`, `close` the tab and point at an element (`hover`) join the ones that act. Reads that follow one another on different tabs run side by side, and a batch's reads hold at most 60,000 characters. A batch that names its tabs or reads answers `tabs`, one per tab: `{ page, url, title, opened?, closed?, steps, reads?, changes? }`. A batch that only reads, collects, goes to addresses, scrolls, waits and points asks nothing, on tabs open or ones it opens; back, a reload and closing a tab are changes, asked about as typing and clicks are.",
    "author": "recued",
    "kind": "dom",
    "surface_kind": "authoring",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "dom",
      "core.dom",
      "extension",
      "write"
    ],
    "input": {
      "bridge_id": null,
      "target": null,
      "page": null,
      "steps": null
    },
    "output": {
      "done": "done",
      "of": "of",
      "steps": "steps",
      "page": "page",
      "url": "url",
      "title": "title",
      "changes": "changes",
      "tabs": "tabs",
      "video_frames": "video_frames"
    }
  },
  {
    slug: 'dom-bridges', name: 'List browser bridges',
    description: 'List paired Browser Bridge IDs, labels and online status from the server. Reads no page and works while all browsers are offline.',
    author: 'recued', kind: 'dom' as const, surface_kind: 'reading' as const, version: 1, category: 'data' as const,
    risk_tier: 'read' as const, tags: ['kernel', 'dom', 'core.dom', 'browser', 'read'], input: { target: null },
    output: { bridges: 'bridges', complete: 'complete' },
  },
  {
    "slug": "dom-tabs",
    "name": "DOM Tabs",
    "description": "List readable tabs across paired Browser Bridges, or only bridge_id. Each tab includes its browser ID, label and a browser-bound page handle. Also returns per-browser status, complete and truncated; empty, unavailable and partial lists stay distinct. With address, resolve within one selected browser and return matching tabs. Several eligible browsers require bridge_id before a URL workflow; subsequent page handles keep their owning browser. Discovery changes no browser selection and sends no writes.",
    "author": "recued",
    "kind": "dom",
    "surface_kind": "reading",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "dom",
      "core.dom",
      "extension",
      "read"
    ],
    "input": {
      "bridge_id": null,
      "target": null,
      "address": null
    },
    "output": {
      "tabs": "tabs",
      "bridges": "bridges",
      "complete": "complete",
      "truncated": "truncated"
    }
  },
  {
    "slug": "dom-open",
    "name": "DOM Open",
    "description": "Kernel backing ingredient for the Tier-K `core.dom.open` op (D-335). Given a `target` URL pattern and an `address` on it (op args; not `url`, which a manifest reserves for an HTTP ingredient's fixed endpoint), opens the address in a new background tab of the browser of the paired Browser Bridge, never in a tab already open, waits for the page to load, and returns `{ page, url, title }` of the loaded page; `page` is the handle `core.dom.inspect` takes next. Only an http or https address on `target` is opened (DOM_PAGE_NOT_MATCHING otherwise); a page that redirects off `target` has its tab closed. A recorded redirect may supply an exact `landing_origin` within the Browser Bridge's grants. In that case the new tab must land on that origin and the opening address must still be on `target`. read-tier: does not ask (the owner, 2026-11-23), though the page is asked for as the owner, signed in, and an address can carry data to its site. A tab that opened but could not be read in time fails ACTION_DELIVERY_UNCERTAIN: list the tabs before opening it again.",
    "author": "recued",
    "kind": "dom",
    "surface_kind": "reading",
    "version": 1,
    "category": "action",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "dom",
      "core.dom",
      "extension",
      "write"
    ],
    "input": {
      "bridge_id": null,
      "target": null,
      "address": null,
      "landing_origin": null
    },
    "output": {
      "page": "page",
      "url": "url",
      "title": "title"
    }
  },
  {
    "slug": "dom-wait",
    "name": "DOM Wait",
    "description": "Kernel backing ingredient for the Tier-K `core.dom.wait` op (D-335 slice H). Given a `target` URL pattern, a `page` (the handle `core.dom.tabs`, `core.dom.open` or `core.dom.inspect` answered) and a CSS `selector`, waits in that page of the paired Browser Bridge until an element matching the selector is shown — or, with `until: \"gone\"`, until none is — holding `text` when given (case and spacing ignored), for at most `timeout_seconds` (default 10, at most 30). Returns `{ page, url, title, found, waited_ms }`; `found: false` means it was not met in time, which is an answer, not an error. A page that reloads or goes to another address while waiting fails DOM_SELECTOR_NOT_FOUND: list the tabs for its new handle. read-tier: changes nothing on the page. D-335 slice T: called with a `page`, the answer also says what changed on that page (`changes`): the page is read again, and the lines new since its last read come with their numbers and refs (a `from` at one reads on there), with those that went, or it says nothing changed; a page it loaded, or one never read, answers its first lines. A run reviewed before it starts gets none.",
    "author": "recued",
    "kind": "dom",
    "surface_kind": "reading",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "dom",
      "core.dom",
      "extension",
      "read"
    ],
    "input": {
      "bridge_id": null,
      "target": null,
      "page": null,
      "selector": null,
      "until": null,
      "text": null,
      "timeout_seconds": null
    },
    "output": {
      "page": "page",
      "url": "url",
      "title": "title",
      "found": "found",
      "waited_ms": "waited_ms",
      "changes": "changes"
    }
  },
  {
    "slug": "dom-table",
    "name": "DOM Table",
    "description": "Kernel backing ingredient for the Tier-K `core.dom.table` op (D-335 slice H). Given a `target` URL pattern and a `page` (the handle `core.dom.tabs`, `core.dom.open` or `core.dom.inspect` answered), reads one table in that page of the paired Browser Bridge — a `<table>`, or an ARIA table or grid: the one `ref` or `selector` names, the first shown one inside it, or the one it is in; with neither, the page's first shown table — as `{ page, url, title, columns, rows, truncated }`. `columns` are the header rows' text (`column N` without one); each row is the text a person sees in each cell, a cell spanning several filling each, and a form field's value read (a password, hidden, sign-in code or payment card field's left out). At most 500 rows and 40,000 characters, with `truncated: true` when the table did not fit. Hidden rows and text are not read. read-tier: changes nothing on the page.",
    "author": "recued",
    "kind": "dom",
    "surface_kind": "reading",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "dom",
      "core.dom",
      "extension",
      "read"
    ],
    "input": {
      "bridge_id": null,
      "target": null,
      "page": null,
      "ref": null,
      "selector": null
    },
    "output": {
      "page": "page",
      "url": "url",
      "title": "title",
      "columns": "columns",
      "rows": "rows",
      "truncated": "truncated"
    }
  },
  {
    "slug": "dom-screenshot",
    "name": "DOM Screenshot",
    "description": "Kernel backing ingredient for the Tier-K `core.dom.screenshot` op (D-335 slice H). Needs Browser Bridge 0.0.5 with \"Allow screenshots\" turned on in its side panel (Chrome captures a tab only for an extension holding `<all_urls>`, which the owner grants there); without it the step fails ROLE_RESTRICTION, saying how to turn it on, and no tab moves. Given a `target` URL pattern and a `page` (the handle `core.dom.tabs`, `core.dom.open` or `core.dom.inspect` answered), takes a picture of that page as Chrome draws it in the browser of the paired Browser Bridge: the visible part of the page, or the element `ref` or `selector` names, scrolled into view when it is not. Chrome only pictures the tab in front, so the Bridge brings the tab forward for a moment and then puts back the tab the owner was on. The picture is a JPEG of at most 1568 pixels on its longer side, and it pictures the page as shown, embedded frames and form fields included. Pass `screen` for one screen of a long page, counted from 1 at its top, each a Page Down (seven eighths of a window) below the one before: of the page, of the panel an app scrolls instead, or of the element `ref` or `selector` names when it scrolls its content or is taller than what shows; whatever the screenshot scrolled is put back once the picture is taken (Browser Bridge 0.0.8; an older one fails ROLE_RESTRICTION, saying to update it). Returns `{ page, url, title, image, width, height, screen, screens }`, where `screen` is the screen pictured (for the page as shown, the one it begins in) of `screens`, and `image` is `{ type: \"image\", image_id, mime_type, width, height }`: the server keeps the picture for 10 minutes, an AI app connected over MCP receives it as an image beside the result, and the run's history keeps only this reference. A minimized Chrome window fails ROLE_RESTRICTION. Pass filename to save a PNG or JPEG to the owner’s files and return its file descriptor. read-tier: does not ask.",
    "author": "recued",
    "kind": "dom",
    "surface_kind": "reading",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "dom",
      "core.dom",
      "extension",
      "read"
    ],
    "input": {
      "bridge_id": null,
      "target": null,
      "page": null,
      "ref": null,
      "selector": null,
      "screen": null,
      "capture": null,
      "crop": null,
      "filename": null
    },
    "output": {
      "page": "page",
      "url": "url",
      "title": "title",
      "image": "image",
      "file": "file",
      "width": "width",
      "height": "height",
      "screen": "screen",
      "screens": "screens",
      "crop": "crop",
      "video_frame": "video_frame",
      "ocr_regions": "ocr_regions"
    }
  },
  {
    "slug": "dom-read-image-line",
    "name": "Read a line in a browser image",
    "description": "Capture one observed page with the Browser Bridge's screenshot grant. Find a unique visible line using local Tesseract, crop that same PNG with local ImageMagick, and ask a configured vision model for the requested parts. Keep visible presence and literal transcription separate. Return the captured page and URL, image dimensions, capture and crop digests, and observations. An ambiguous or missing OCR match returns its status without sending an image to a model.",
    "author": "recued",
    "kind": "dom",
    "surface_kind": "reading",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": ["kernel", "dom", "core.dom", "extension", "read"],
    "input": {
      "bridge_id": null,
      "target": null,
      "page": null,
      "ref": null,
      "selector": null,
      "screen": null,
      "find": null,
      "parts": null
    },
    "output": {
      "page": "page",
      "url": "url",
      "title": "title",
      "screen": "screen",
      "screens": "screens",
      "width": "width",
      "height": "height",
      "status": "status",
      "matches": "matches",
      "find": "find",
      "region": "region",
      "capture_sha256": "capture_sha256",
      "crop_sha256": "crop_sha256",
      "parts": "parts"
    }
  },
  {
    "slug": "dom-scroll",
    "name": "DOM Scroll",
    "description": "Kernel backing ingredient for the Tier-K `core.dom.scroll` op (D-335 slice U). Given a `target` URL pattern and a `page` (the handle `core.dom.tabs`, `core.dom.open` or `core.dom.inspect` answered), scrolls that page in the browser of the paired Browser Bridge a screen at a time, as Page Down does (each screen seven eighths of a window below the one before), and leaves it there: `to` is `next` (the default), `previous`, `top` or `bottom`, or `screen` names one counted from 1 at the top. It scrolls the page, or the panel an app scrolls instead (a mail list, a chat), or the element `ref` or `selector` names when it scrolls its content or is taller than what shows; then it waits up to a second and a half for the page to draw what that brought in (a feed that loads more as it is scrolled). Returns `{ page, url, title, screen, screens }` and, as typing and clicks do, `changes`: the lines new on the page since it was last read, with their numbers and refs. Needs Browser Bridge 0.0.8; an older one fails ROLE_RESTRICTION, saying to update it. read-tier: does not ask.",
    "author": "recued",
    "kind": "dom",
    "surface_kind": "reading",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "dom",
      "core.dom",
      "extension",
      "read"
    ],
    "input": {
      "bridge_id": null,
      "target": null,
      "page": null,
      "ref": null,
      "selector": null,
      "to": null,
      "screen": null
    },
    "output": {
      "page": "page",
      "url": "url",
      "title": "title",
      "screen": "screen",
      "screens": "screens",
      "changes": "changes"
    }
  },
  {
    "slug": "dom-download",
    "name": "DOM Download",
    "description": "Kernel backing ingredient for the Tier-K `core.dom.download` op (D-335 slice AP). Needs a Browser Bridge that runs `download_file` (the release after 0.0.7); an older one fails ROLE_RESTRICTION, saying to update it. Given a `target` URL pattern and a `page` (the handle `core.dom.tabs`, `core.dom.open` or `core.dom.inspect` answered), fetches the file the page links to, as the page would fetch it with its cookies: the link `ref` or `selector` names (its `href`, or an element's `src`), or `address`. At most 2,500,000 bytes; a larger file fails, saying its size. The server keeps the file among the owner's files (`data.file.received`, origin `browser_download`) and returns `{ page, url, title, address, file_ref, filename, mime_type, size_bytes, sha256 }`, never the bytes: `file_ref` is the `file:` ref Read a PDF's text, `document.read` and the CSV Toolkit take. read-tier: changes nothing on the page.",
    "author": "recued",
    "kind": "dom",
    "surface_kind": "reading",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "dom",
      "core.dom",
      "extension",
      "read",
      "file"
    ],
    "input": {
      "bridge_id": null,
      "target": null,
      "page": null,
      "ref": null,
      "selector": null,
      "address": null
    },
    "output": {
      "page": "page",
      "url": "url",
      "title": "title",
      "address": "address",
      "file_ref": "file_ref",
      "record_id": "record_id",
      "filename": "filename",
      "mime_type": "mime_type",
      "size_bytes": "size_bytes",
      "sha256": "sha256"
    }
  },
  {
    "slug": "http-get",
    "name": "HTTP Get",
    "description": "Kernel backing ingredient for the Tier-K `core.http.get` op (D-345). The server fetches a public web address itself (no browser, nothing of the owner's sent: no cookies, no credentials) and returns what the site answered: `{ url, status, status_text, type, size, headers, json?, text?, truncated?, note? }` — `url` after redirects, `json` parsed for a JSON answer, `text` up to 40,000 characters for any other text, and for anything else a `note` that Download takes it. `headers_only: true` asks for the headers alone (HEAD). Use `feed_address` alone for up to 16 public RSS or Atom items as JSON over HTTPS, with no redirects. Refuses an address that is not public (loopback, private, link-local, shared, metadata), checked for every address the name resolves to and every redirect. read-tier: changes nothing.",
    "author": "recued",
    "kind": "storage",
    "surface_kind": "reading",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "http",
      "core.http",
      "web",
      "read"
    ],
    "input": {
      "address": null,
      "feed_address": null,
      "headers_only": false
    },
    "output": {
      "url": "url",
      "status": "status",
      "status_text": "status_text",
      "type": "type",
      "size": "size",
      "headers": "headers",
      "json": "json",
      "text": "text",
      "truncated": "truncated",
      "note": "note",
      "redirected": "redirected"
    }
  },
  {
    "slug": "http-read",
    "name": "HTTP Read",
    "description": "Kernel backing ingredient for the Tier-K `core.http.read` op (D-345). The server fetches a public web address itself (no browser, nothing of the owner's sent) and returns the page as readable text: title, headings as `#` lines, paragraphs, list items, table rows, links as `[text](address)` — read from its `<main>` when it has one. `{ url, status, title, text, from, next, of }`: 40,000 characters a part from `from`, `next` the offset of the next part (null at the end), `of` the whole text's length. A file that is not text is refused, saying Download takes it. read-tier: changes nothing.",
    "author": "recued",
    "kind": "storage",
    "surface_kind": "reading",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "http",
      "core.http",
      "web",
      "read"
    ],
    "input": {
      "address": null,
      "from": 0
    },
    "output": {
      "url": "url",
      "status": "status",
      "title": "title",
      "text": "text",
      "from": "from",
      "next": "next",
      "of": "of",
      "cut_at_bytes": "cut_at_bytes"
    }
  },
  {
    "slug": "http-download",
    "name": "HTTP Download",
    "description": "Kernel backing ingredient for the Tier-K `core.http.download` op (D-345). The server fetches a file from a public web address itself (no browser, nothing of the owner's sent) and keeps it among the owner's files (`data.file.received`, origin `http_download`), up to 25 MB: `{ url, file_ref, record_id, filename, mime_type, size_bytes, sha256 }`, never the bytes. `file_ref` is the `file:` ref `document.read` (PDFs, Word and more), the CSV recipes and the archive packs take. An answer that is not 2xx keeps nothing. read-tier: changes nothing outside the owner's files.",
    "author": "recued",
    "kind": "storage",
    "surface_kind": "reading",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "http",
      "core.http",
      "web",
      "read",
      "file"
    ],
    "input": {
      "address": null
    },
    "output": {
      "url": "url",
      "file_ref": "file_ref",
      "record_id": "record_id",
      "filename": "filename",
      "mime_type": "mime_type",
      "size_bytes": "size_bytes",
      "sha256": "sha256"
    }
  },
  {
    "slug": "email-get",
    "name": "Fetch a single email record from a warehouse collection",
    "description": "Return one record from `data.email.{slug}.*` by record_id. `record_id` comes from `email-list` or `email-search` output (the provider's `source_id` hashed to a 32-char SHA-256 prefix — stable across re-syncs). `record.body_inline` carries plaintext bodies up to 64 KB; larger messages spill to the CAS blob store accessible via `record.blob_hash`. `hot_fields` exposes `{ from, to, cc, subject, thread_id, folder, direction, is_read, has_attachments, labels?, message_id, rfc_message_id? }`; `direction` is the provider-canonical `inbound | outbound | draft | unknown`, `message_id` is provider-native, and `rfc_message_id`, when present, is the normalized RFC 5322 header value.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "email",
      "mail",
      "warehouse",
      "get"
    ],
    "input": {
      "slug": null,
      "record_id": null
    },
    "output": {
      "record": "record"
    }
  },
  {
    "slug": "email-list",
    "name": "List emails from a mail warehouse collection",
    "description": "Return records from `data.email.{slug}.*` filtered by hot-field equality, `received_at` range, and limit. Hot fields: `{ from, to, cc, subject, thread_id, folder, direction, is_read, has_attachments, labels?, message_id, rfc_message_id? }`; `direction` is the provider-canonical `inbound | outbound | draft | unknown`, `message_id` is provider-native, and `rfc_message_id`, when present, is the normalized RFC 5322 header value. Set `metadata_only: true` to strip both `body_inline` and `blob_hash` at the kernel boundary before records enter recipe state; use `email-get` when body materialization is intended. IMAP collections key `folder` to the RFC-5322 folder path (`INBOX`, `INBOX/Archive`, …); Gmail folds labels into the first match from `INBOX > IMPORTANT > STARRED > SENT > DRAFT`; Graph stores the Graph `parentFolderId`. Direction instead uses Gmail system labels, the queried Graph well-known folder, IMAP RFC 6154 special-use flags, or strong enrolled-account header evidence; unknown is never treated as inbound.",
    "author": "recued",
    "kind": "storage",
    "version": 2,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "email",
      "mail",
      "warehouse",
      "list"
    ],
    "input": {
      "slug": null,
      "metadata_only": false
    },
    "output": {
      "records": "records"
    }
  },
  {
    "slug": "email-search",
    "name": "Full-text search across warehouse emails",
    "description": "Run a SQLite FTS5 query against `data.email.{slug}.*` message bodies. Returns ranked matches (lower = better; FTS5 BM25 default). Messages above 64 KB are stored in CAS and NOT FTS-indexed — documented limit matching the `shared-search` + collection table semantics. Typical recipes pair this with `email-get` to fetch the hit's full body for downstream transforms / AI functions.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "email",
      "mail",
      "warehouse",
      "search",
      "fts"
    ],
    "input": {
      "slug": null,
      "query": null
    },
    "output": {
      "matches": "matches"
    }
  },
  {
    "slug": "enrichment-list",
    "name": "Enrichment List",
    "description": "Governed read into data.enrichment. Filters by topic + optional scope + optional target_id. Returns paginated rows ordered by ingested_at descending. Used by alert recipes to look up cheap pre-summarized rollups (e.g., topic: 'calendar_event_rollup') without paginating through timeline-read.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "enrichment",
      "warehouse",
      "read"
    ],
    "input": {
      "topic": null,
      "scope": null,
      "target_id": null,
      "authored_by_recipe_id": null,
      "limit": null,
      "offset": null
    },
    "output": {
      "entries": "entries",
      "next_cursor": "next_cursor"
    }
  },
  {
    "slug": "enrichment-upsert",
    "name": "Enrichment Upsert",
    "description": "Generic write into data.enrichment. Looks up `topic` in the registry, validates `value` against the topic's value_schema, upserts by (topic, scope, target_id, authored_by_recipe_id) for Shape A topics or by (topic, _id) for Shape B derived entities. Idempotent — re-runs replace in place. Engine stamps source / recipe / model hashes for staleness; cascade engine fires on subsequent source-record changes per the topic's policy preset. ONE ingredient covers all enrichment topics — adding a new topic is a registry entry plus a producer, no kernel surface change.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "enrichment",
      "warehouse",
      "write"
    ],
    "input": {
      "topic": null,
      "scope": null,
      "id": null,
      "value": null,
      "authored_by_recipe_id": null,
      "mode": null
    },
    "output": {
      "_id": "_id",
      "wrote": "wrote"
    }
  },
  {
    "slug": "form-response-list",
    "name": "List accepted form responses",
    "description": "Return a bounded page of owner-approved data.form_response records with optional endpoint, form-definition, lifecycle, and keyset filters. Records include mutable working values and visitor identity; the sealed Reception submission remains the immutable evidence twin. The operation is owner-default-only and contracted execution is fenced to the exact data.form_response scope.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "form-response",
      "warehouse",
      "reception",
      "list"
    ],
    "input": {
      "endpoint_id": null,
      "form_definition_id": null,
      "lifecycle_states": null,
      "before": null,
      "limit": 100
    },
    "output": {
      "records": "records",
      "next_cursor": "next_cursor"
    }
  },
  {
    "slug": "form-response-get",
    "name": "Fetch an accepted form response",
    "description": "Return one owner-approved intake response from `data.form_response` by submission_id. The full frozen form definition, arbitrary visitor values, visitor identity, and metadata are returned only through this explicit recipe-side read. The operation is owner-default-only, and contracted execution is additionally evaluated against the exact `data.form_response` scope.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "form-response",
      "warehouse",
      "reception",
      "get"
    ],
    "input": {
      "submission_id": null
    },
    "output": {
      "record": "record"
    }
  },
  {
    "slug": "form-response-set-state",
    "name": "Advance a form response's lifecycle",
    "description": "Move one `data.form_response` record through the owner's lifecycle: received, in_review, accepted, declined, or no_show. This is the only recipe operation that changes lifecycle, and it changes state and nothing else. Owner UI/admin RPCs may edit the working answers or visitor identity; use form-response-get to read the record. The sealed, never-edited record of what the visitor actually submitted lives on the reception submission, so neither kind of owner change rewrites history. `no_show` means the response was accepted and the person did not turn up \u2014 it is deliberately distinct from `declined` (you turned them down), because a repeat-no-show rule cannot be computed once the two collapse. Re-applying the state a record already has is a no-op and does not move `state_changed_at`. The operation is owner-default-only, and contracted execution is additionally evaluated against the exact `data.form_response` scope.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "form-response",
      "warehouse",
      "reception",
      "lifecycle"
    ],
    "input": {
      "submission_id": null,
      "lifecycle_state": null
    },
    "output": {
      "record": "record"
    }
  },
  {
    "slug": "webhook-conversation-track",
    "name": "Track a GitHub conversation",
    "description": "Use the event that started this recipe to update a private review for one GitHub repository. Pass the webhook event reference and the project as owner/name. Returns only whether the event was accepted. Nothing is sent to GitHub.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": ["kernel", "webhook", "github"],
    "input": {
      "event_ref": null,
      "project": null
    },
    "output": {
      "accepted": "accepted"
    }
  },
  {
    "slug": "webhook-event-get",
    "name": "Fetch one accepted webhook event for the active recipe run",
    "description": "Return one decoded accepted webhook event through the D-201 consumer-binding gate. The authored input carries only an opaque event_ref; the engine supplies the recipe_id and run_id out of unforgeable StepMeta. Authorization requires the current installed binding, exact recipe trigger, scoped_read grant, active dispatch, and payload pin both before and after decryption. It never returns raw request bytes, signature headers, credentials, or sibling batch events.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "webhook",
      "accepted-event",
      "scoped-read"
    ],
    "input": {
      "event_ref": null
    },
    "output": {
      "event": "event",
      "delivery": "delivery",
      "payload": "payload"
    }
  },
  {
    "slug": "file-delete",
    "name": "Delete a file record from a warehouse file collection",
    "description": "Remove a single record from the named file instance. Rejects with `FILE_CAPABILITY_DENIED` when the instance lacks the `delete` cap, `FILE_INSTANCE_DEGRADED` when auth has drifted, `FILE_NOT_FOUND` when the record is already gone. Adapter-side semantics are hard-delete — no trash / undo layer. Returns `{ ok: true }` on success.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "destructive",
    "tags": [
      "kernel",
      "file",
      "warehouse",
      "delete"
    ],
    "input": {
      "slug": null,
      "path": null
    },
    "output": {
      "ok": "ok"
    }
  },
  {
    "slug": "file-get",
    "name": "Fetch a single file record from a warehouse collection",
    "description": "Return one record from `data.file.{slug}.*` by record_id. `record_id` comes from `file-list` output (stable SHA-256 prefix of the file's relative path). The response's `record.body_inline` contains text bodies up to 64 KB; larger files live in the CAS blob store (reachable via `record.blob_hash`). Files above `max_body_bytes` return metadata only with `hot_fields.on_disk_only = true`.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "file",
      "warehouse",
      "get"
    ],
    "input": {
      "slug": null,
      "record_id": null
    },
    "output": {
      "record": "record"
    }
  },
  {
    "slug": "file-list",
    "name": "List files in a warehouse file collection",
    "description": "Return records from `data.file.{slug}.*` filtered by hot-field equality, `received_at` range, and limit. Use `file-get` to fetch the full body of a specific record_id. Recipes typically walk the results with a `foreach` transform. Files above the collection's `max_body_bytes` have `hot_fields.on_disk_only = true` and no body_inline — callers that want their bytes read them from disk via the `hot_fields.path` relative path.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "file",
      "warehouse",
      "list"
    ],
    "input": {
      "slug": null
    },
    "output": {
      "records": "records"
    }
  },
  {
    "slug": "file-move",
    "name": "Move a file record between warehouse file locations",
    "description": "Relocate a record from `(from_slug, from_path)` to `(to_slug, to_path)`. Destination slug may equal source slug — the server handles cross-adapter moves by staging the body through a bounded buffer. Executed as read-source → write-destination → delete-source; a failure on destination-write leaves the source intact (rollback), but a failure AFTER destination-write (during source-delete) is NOT rolled back because the destination is the desired outcome. Both instances need `write` + `delete` caps respectively and must be in `healthy` auth_state. Returns `{ ok: true }` on success.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "destructive",
    "tags": [
      "kernel",
      "file",
      "warehouse",
      "move"
    ],
    "input": {
      "from_slug": null,
      "from_path": null,
      "to_slug": null,
      "to_path": null
    },
    "output": {
      "ok": "ok"
    }
  },
  {
    "slug": "file-render-markdown-template",
    "name": "Render a strict Markdown template",
    "description": "Fill one bounded UTF-8 Markdown data.file template with a closed set of scalar values and return one run-scoped temp file_ref plus SHA-256 hashes. Strict v1 accepts only response.<field>, visitor.email, and system.accepted_date placeholders in text positions; missing or malformed placeholders fail before file creation. Inserted values are escaped as Markdown text and cannot select link destinations, reference labels, or attributes. Raw angle-bracket markup, Pandoc raw-output attributes, template backslashes/TeX control sequences, YAML metadata, and Markdown images are refused, so a later local renderer cannot turn the template into code or an implicit local/network resource read. Authored input exposes no local path, shell, flags, network fetch, or executable template mode. The local CAS source identity and hash are revalidated. The temp result is confined to the current run and must be consumed or persisted before run cleanup; its absolute path is redacted from durable commit output. MCP-reserved and recipe-internal.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "file",
      "markdown",
      "template",
      "deterministic",
      "temp",
      "d-200"
    ],
    "input": {
      "template_file_ref": null,
      "values": null,
      "strict": true
    },
    "output": {
      "file_ref": "file_ref",
      "template_sha256": "template_sha256",
      "content_sha256": "content_sha256",
      "used_keys": "used_keys",
      "missing_keys": "missing_keys"
    }
  },
  {
    "slug": "file-persist",
    "name": "Persist a temp file to durable storage",
    "description": "Keep a run-scoped temp file_ref (a storage:'temp' cli op's output) by ingesting its bytes into the content-addressed data.file.received warehouse, returning a durable cas_ref record_id. The explicit, gateable temp->cas keep step (D-185 §2): without it a temp artifact is reclaimed at run end, so a recipe that wants the converted/extracted file to survive adds one core.storage.file.persist step. Input is a temp file_ref; a cas ref is already durable and is rejected. The bytes are read CONFINED to the producing run's scratch root (no separate file.read gate — the producing op was already gated as its own write-tier step). Gated under the data.file scope like data-file-read.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "file",
      "warehouse",
      "write",
      "persist",
      "cas"
    ],
    "input": {
      "ref": null
    },
    "output": {
      "cas_ref": "cas_ref",
      "record_id": "record_id",
      "mime_type": "mime_type",
      "filename": "filename",
      "size_bytes": "size_bytes"
    }
  },
  {
    "slug": "file-read",
    "name": "Read a file record from a warehouse file collection",
    "description": "Fetch the full body of a single record on the named file instance. Returns `{ body_b64, mime? }` — bytes are base64-encoded to keep the rpc envelope JSON-clean. `mime` rides on a cheap stat-equivalent probe; absent when the adapter cannot determine it. Missing records reject with `FILE_NOT_FOUND`; use `file-stat` first when the caller wants to branch on existence without paying for the body. Subject to the adapter's v1 size ceiling — bodies above it reject with `FILE_TOO_LARGE`.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "file",
      "warehouse",
      "read"
    ],
    "input": {
      "slug": null,
      "path": null
    },
    "output": {
      "body_b64": "body_b64",
      "mime": "mime"
    }
  },
  {
    "slug": "file-read-temp",
    "name": "Read a run-scoped temp file back into the run",
    "description": "Read the bytes of a run-scoped temp file_ref (a storage:'temp' cli op's output) back into the recipe as { bytes_b64, mime_type, filename, size_bytes }, so a step can RENDER what a previous step produced without keeping a copy of it. The read sibling of core.storage.file.persist and its deliberate opposite: persist ingests a temp artifact into the durable warehouse, this one hands the bytes straight to the output block and lets the artifact be reclaimed at run end. That is what makes a live view of a file on disk possible — a preview drawn from a persisted copy is a cache with no invalidation, because the file it was made from can change underneath it and the copy cannot know. Bytes are read CONFINED to the producing run's scratch root (no separate file.read gate — the producing op was already gated as its own write-tier step), and a cas ref or any path outside that run's scratch is rejected. Capped at 2 MB: this exists to draw a thumbnail-sized artifact inline, not to move bulk data through the rpc envelope. Gated under the data.file scope like file-persist / data-file-read.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "file",
      "temp",
      "read",
      "preview"
    ],
    "input": {
      "ref": null
    },
    "output": {
      "bytes_b64": "bytes_b64",
      "mime_type": "mime_type",
      "filename": "filename",
      "size_bytes": "size_bytes"
    }
  },
  {
    "slug": "file-set-scan-status",
    "name": "Report a file's virus-scan verdict",
    "description": "Patch a data.file.received record's scan_status hot field to a local virus scanner's verdict ('clean' / 'flagged'; 'pending' / 'unscanned' are also accepted) and emit an `updated` event. The reception inbox reads scan_status back, so a 'flagged' upload surfaces a sharper warning at approve while a 'clean' one clears the advisory scan-gate (D-173 P5). Idempotent: re-reporting the same verdict is a no-op (no spurious `updated`). Each scan speaks for itself: a file one scan flagged stays flagged when another calls it clean, and only the recipe that flagged it takes that back, by a later verdict of its own; the returned `scan_status` is what the file has now. Driven by the ClamAV scanner pack's reactive recipe after a local clamdscan over a freshly-ingested file. MCP-RESERVED: this kernel ingredient (author 'recued') is never exposed as an agent tool, so an external AI agent can never forge a 'clean' verdict on a malicious file — only the local scan recipe writes here. Gated under the data.file scope like file-persist / data-file-read.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "file",
      "warehouse",
      "write",
      "scan",
      "verdict",
      "security"
    ],
    "input": {
      "record_id": null,
      "status": null
    },
    "output": {
      "record_id": "record_id",
      "scan_status": "scan_status"
    }
  },
  {
    "slug": "file-stat",
    "name": "Stat a file record in a warehouse file collection",
    "description": "Cheap metadata read for a single record on the named file instance — `{ exists, size_bytes?, modified_at_ms?, mime? }`. Missing records surface as `{ exists: false }` (not an error) so recipes can use file-stat as an \"does this exist?\" probe. Other adapter failures (permission denied, IO error) propagate as typed errors. `mime` is adapter-best-effort: fs derives from extension, s3 reports stored Content-Type, ext-downloads reads `chrome.downloads.mime` — absent when the adapter cannot determine it.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "file",
      "warehouse",
      "stat"
    ],
    "input": {
      "slug": null,
      "path": null
    },
    "output": {
      "exists": "exists",
      "size_bytes": "size_bytes",
      "modified_at_ms": "modified_at_ms",
      "mime": "mime"
    }
  },
  {
    "slug": "file-describe",
    "name": "Look up one stored file",
    "description": "D-417 — one stored file's details by its id alone, wherever it is kept: received, in a watched folder, or a connected file source's. Returns { found, file_id, filename, mime_type, size, folder, origin, scan_status, version }, never what is in it. file_id is the file's own id, also when the id given is that of the copy a message keeps. folder is said as save-to-folder takes one, and null for a file in none. version tells this file from another saved later under the same name in the same place. found is false when no such file is here now, or with missing: 'refuse' the read fails FILE_UNAVAILABLE, which an automation reports to the owner and keeps running past (a fail_on over found is never reported).",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "file",
      "warehouse",
      "read"
    ],
    "input": {
      "file_id": null,
      "missing": null
    },
    "output": {
      "found": "found",
      "file_id": "file_id",
      "filename": "filename",
      "mime_type": "mime_type",
      "size": "size",
      "folder": "folder",
      "origin": "origin",
      "scan_status": "scan_status",
      "version": "version"
    }
  },
  {
    "slug": "file-scan",
    "name": "Check files for viruses",
    "description": "D-417 — the virus check a recipe asks for before it uses files: file_ids, a list. Returns { clean: true, files } only when every one is clean. A file no scan has checked is scanned now, by the scan recipe installed on this server (a recipe that starts on a received file and writes set-scan-status: the ClamAV and Windows Defender scan packs). A file that is flagged, gone, or that the scan could not check fails FILE_UNAVAILABLE, which an automation reports to the owner and keeps running past; with no scan installed the step fails NOT_CONFIGURED, which stops the automation and says what to install. Received files only: pass the copy core.mail.file-compose made of a connected folder's file (its attachments), not the folder's own id. An empty list is clean. Put it behind a setting that starts off: Recued sends without a scan unless the owner asks for one.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "file",
      "security",
      "virus-scan",
      "read"
    ],
    "input": {
      "file_ids": null
    },
    "output": {
      "clean": "clean",
      "files": "files"
    }
  },
  {
    "slug": "file-write",
    "name": "Write a file record to a warehouse file collection",
    "description": "Persist bytes to a record on the named file instance. Body is base64-encoded in the input so the rpc envelope stays JSON-clean. `mime` is optional — when omitted the adapter falls back to extension-based detection (fs) or the adapter's default (s3, ext-downloads). Creates the record when absent, overwrites in place when present. Rejects with `FILE_CAPABILITY_DENIED` when the instance lacks the `write` cap, `FILE_INSTANCE_DEGRADED` when auth has drifted, `FILE_TOO_LARGE` when the body exceeds the adapter's v1 ceiling. Returns `{ ok: true, bytes_written }` on success.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "file",
      "warehouse",
      "write"
    ],
    "input": {
      "slug": null,
      "path": null,
      "body_b64": null,
      "mime": null
    },
    "output": {
      "ok": "ok",
      "bytes_written": "bytes_written"
    }
  },
  {
    "slug": "http-watcher",
    "name": "HTTP Watcher",
    "description": "Fetches `target_url` and fires when its body changed; with `once_per_change: true` the server remembers the page and hands it back as `previous_body`. Without it, pass the `hash` you stored last as `previous_hash` (or an `etag` as `previous_etag`) and store the new one yourself, or every check fires. The first check fires, with `previous_body: null`. The server moves its memory on only when the run that reported a change completes, so a run that fails reports the change again at the next check, and a recipe using it writes nothing. Compares a SHA-256 of the body (the ETag only when you pass `previous_etag`). Kernel ingredient — the watcher dispatcher owns the fetch; authors pass the URL via recipe step input (not the attested HTTP url key).",
    "author": "recued",
    "kind": "http",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "watcher",
      "http",
      "polling",
      "trigger"
    ],
    "input": {
      "target_url": null,
      "previous_etag": null,
      "previous_hash": null,
      "once_per_change": null
    },
    "output": {
      "should_run": "should_run",
      "body": "body",
      "status": "status",
      "etag": "etag",
      "hash": "hash",
      "previous_body": "previous_body"
    }
  },
  {
    "slug": "link-create",
    "name": "Create a typed cross-collection link",
    "description": "Recipe-friendly write into the links graph. Accepts `source` / `target` as combined `<collection>:<id>` strings (e.g., `data.mail:msg-abc`) — the kernel adapter splits on the colon. `kind` carries the link taxonomy (`extraction.derived_contact`, `extraction.thread_participant`, …); engine-emitted kinds prefixed `execution.*` are reserved. Optional `confidence` (0–1) + `evidence` short string surface in the Memory tab provenance block. Idempotent on (source, target, kind): re-runs replace the prior row's confidence + evidence in place (no duplicate accretion).",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "link",
      "warehouse",
      "write",
      "graph-builder"
    ],
    "input": {
      "source": null,
      "target": null,
      "kind": null,
      "confidence": null,
      "evidence": null,
      "authored_by_recipe_id": null
    },
    "output": {
      "link": "link"
    }
  },
  {
    "slug": "link-delete",
    "name": "Delete links by filter",
    "description": "Bulk-delete the links matching the filter, whichever recipe or person wrote them: links are shared, only recipes and the owner write them, and nothing regenerates a deleted one. At least one filter field is required, so an empty filter is refused rather than wiping the table. Returns the number of rows removed.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "link",
      "warehouse",
      "delete"
    ],
    "input": {
      "from_collection": null,
      "from_id": null,
      "to_collection": null,
      "to_id": null,
      "role": null,
      "authored_by_recipe_id": null,
      "since": null,
      "until": null
    },
    "output": {
      "ok": "ok",
      "deleted": "deleted"
    }
  },
  {
    "slug": "link-list",
    "name": "List links",
    "description": "Bulk-read links from the warehouse. Filters AND together; absent fields don't restrict. Indexes cover (from_collection, from_id) for outbound queries and (to_collection, to_id) for inbound queries — both directions are O(index seek).",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "link",
      "warehouse",
      "list"
    ],
    "input": {
      "from_collection": null,
      "from_id": null,
      "to_collection": null,
      "to_id": null,
      "role": null,
      "authored_by_recipe_id": null,
      "since": null,
      "until": null,
      "limit": null
    },
    "output": {
      "links": "links"
    }
  },
  {
    "slug": "mail-body-read",
    "name": "Read mail body",
    "description": "Materialize the full body text of one mail record by (slug, record_id). Hydrates body_inline directly when the body is ≤64 KB, or reads it back from content-addressed storage when the body spilled to a blob_hash (>64 KB) — so a recipe gets usable body text regardless of size. Closes the gap where bodies over 64 KB resolve to nothing via {{step.record.body_inline}} and large messages are silently skipped. Returns { body, found, size_bytes, truncated }: body is an empty string for an empty-but-present body, and null when the record is missing, has no body, or the CAS blob is unresolvable; found is true iff the record exists. Pass max_chars (a positive integer) to cap the returned body for LLM-bound extraction; omit it to get the full body, which is still bounded by a 1,000,000-character safety ceiling for pathologically large messages. truncated is true whenever either cap cut the body. Pairs with mail-get — mail-get returns the raw record (hot_fields + the inline-or-hash body pointer), mail-body-read returns the materialized body string.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "mail",
      "warehouse",
      "read",
      "body"
    ],
    "input": {
      "slug": null,
      "record_id": null,
      "max_chars": null
    },
    "output": {
      "body": "body",
      "found": "found",
      "size_bytes": "size_bytes",
      "truncated": "truncated"
    }
  },
  {
    "slug": "mail-forward-compose",
    "name": "Write a forward of one email",
    "description": "D-348 — a forward of one email in data.mail.{slug} (by record_id), whole: the subject and text the app's Forward writes (the note, then the original's From, Date, Subject, To and Cc, then its whole text; Fwd: on the subject unless it has one) and every file the email came with, by file id. The original is checked at its mailbox first. A read: nothing is sent and nothing is marked read. Send subject, body and attachments with mail-send from the same mailbox. Given recipient (the one address it goes to), it also returns the reconciliation_id that sends this forward once, the same for the email read again or moved, and already_sent when that forward went. It refuses an email it cannot carry whole, never thinning it: MAIL_FORWARD_UNAVAILABLE when no mailbox holds it now, its text is too long to quote, a file is not saved on this server or is over 25 MB, or the server is paused; MAIL_SEND_NOT_CAPABLE when its mailbox cannot send.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "mail",
      "warehouse",
      "read",
      "forward"
    ],
    "input": {
      "slug": null,
      "record_id": null,
      "note": null,
      "recipient": null
    },
    "output": {
      "subject": "subject",
      "body": "body",
      "attachments": "attachments",
      "files": "files",
      "reconciliation_id": "reconciliation_id",
      "already_sent": "already_sent"
    }
  },
  {
    "slug": "mail-attachments-read",
    "name": "List one email's files",
    "description": "D-348 — the files saved from one email in data.mail.{slug} (by record_id), each checked against that email's own mailbox, as the app lists them: attachments (file_id, filename, mime_type, size) for each file this server holds a readable copy of, file_ids (their ids, for mail-send's attachments or a foreach), unavailable (each linked file without one, and why), warnings, and truncated past 100 files. An inline image is listed like an attached file. found is false for an email the mailbox does not hold, or with missing: 'refuse' the read fails MAIL_MESSAGE_GONE, which an automation reports to the owner and keeps running past (a fail_on over found is never reported).",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "mail",
      "warehouse",
      "read",
      "attachments"
    ],
    "input": {
      "slug": null,
      "record_id": null,
      "missing": null
    },
    "output": {
      "found": "found",
      "attachments": "attachments",
      "file_ids": "file_ids",
      "unavailable": "unavailable",
      "warnings": "warnings",
      "truncated": "truncated"
    }
  },
  {
    "slug": "mail-file-compose",
    "name": "Write an email around one file",
    "description": "D-417 — an email that carries one stored file, by its id, ready for mail-send: subject and body (the words given, else the file's name), attachments and file. The file or no email: one gone from the server, over the size an email carries, of a size not known here, or still being written fails FILE_UNAVAILABLE, which an automation reports to the owner and keeps running past. A connected folder's file is attached as a copy, kept in the received files, so what the owner approves is what goes. Given the one address it goes to (recipient), reconciliation_id makes mail-send send this file there once, and already_sent says it went. A read: nothing is sent.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "mail",
      "file",
      "read",
      "attachment"
    ],
    "input": {
      "file_id": null,
      "subject": null,
      "message": null,
      "recipient": null
    },
    "output": {
      "subject": "subject",
      "body": "body",
      "attachments": "attachments",
      "file": "file",
      "reconciliation_id": "reconciliation_id",
      "already_sent": "already_sent"
    }
  },
  {
    "slug": "mail-hand-to-ai-automation",
    "name": "Hand a message to its AI automation",
    "description": "D-410 — the step of a recipe that declares AI automation support (metadata.ai_automation). Hands one message in data.mail.{slug} (address it by record_id, from a mail trigger's context.event.payload) to the AI automation the run's dish is: the automation rates it, works out the floors under its rank from what the message cannot fake, and starts its case's turn in the thread's Chat, under its own grid. Only a run its dish's trigger started hands a message; a dish its owner has not switched over keeps today's rules and hands nothing. Returns { handed, outcome, case_id, reason }: outcome is handed (the message waits for its turn), stood_down (another automation works this thread), or not_handled, with the reason (not_from_trigger, not_switched_over, model_unset, mail_gone, no_sender, own_mail, blocked_sender, automatic_mail; thread_held when stood down).",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "ai",
      "ai-automation",
      "mail"
    ],
    "input": {
      "slug": null,
      "record_id": null
    },
    "output": {
      "handed": "handed",
      "outcome": "outcome",
      "case_id": "case_id",
      "reason": "reason"
    }
  },
  {
    "slug": "mail-mark",
    "name": "Mark a mail message read or unread",
    "description": "Sets or clears the read state of one message in data.mail.{slug}, at the provider AND in the warehouse. Address the message by record_id (from mail-list, mail-get, or a mail-watcher trigger) and pass read: true to mark it read, false to mark it unread. Verified-then-reflected: the provider must confirm the change before the local row moves, so a warehouse that says a message is read is a warehouse the mail server agrees with. If the call fails ambiguously — a timeout or a 5xx, surfaced as MAIL_IO_ERROR — the local row is deliberately left alone and the next sync reconciles whatever actually happened; a recipe that must distinguish 'definitely failed' from 'might have worked' branches on MAIL_IO_ERROR in fail_on. Requires a mailbox enrolled with write access (gmail: gmail.modify, microsoft: Mail.ReadWrite, imap: a read-write mailbox); a read-only enrollment refuses with MAIL_MUTATION_UNSUPPORTED rather than silently doing nothing. Returns { record_id, is_read, is_flagged, folder } — the message's verified state, not the state you asked for.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "mail",
      "warehouse",
      "write-back"
    ],
    "input": {
      "slug": null,
      "record_id": null,
      "read": null
    },
    "output": {
      "record_id": "record_id",
      "is_read": "is_read",
      "is_flagged": "is_flagged",
      "folder": "folder"
    },
    "writes": {
      "collection": "mail",
      "id_output_field": "record_id"
    }
  },
  {
    "slug": "mail-flag",
    "name": "Flag or unflag a mail message",
    "description": "Sets or clears the flagged state of one message in data.mail.{slug} — the star in Gmail, the flag in Outlook, the \\Flagged keyword over IMAP — at the provider AND in the warehouse. Address the message by record_id and pass flagged: true or false. Verified-then-reflected, with the same MAIL_IO_ERROR contract as mail-mark: an ambiguous failure leaves the local row untouched for the next sync to settle. Requires a write-enrolled mailbox (gmail: gmail.modify, microsoft: Mail.ReadWrite, imap: a read-write mailbox). Note that flagging is a signal your other mail clients see immediately — this is the op for 'surface this to me in the app I actually read mail in', which is often more useful than writing a note only Recued can see. Returns { record_id, is_read, is_flagged, folder }.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "mail",
      "warehouse",
      "write-back"
    ],
    "input": {
      "slug": null,
      "record_id": null,
      "flagged": null
    },
    "output": {
      "record_id": "record_id",
      "is_read": "is_read",
      "is_flagged": "is_flagged",
      "folder": "folder"
    },
    "writes": {
      "collection": "mail",
      "id_output_field": "record_id"
    }
  },
  {
    "slug": "mail-move",
    "name": "File a mail message into another folder or label",
    "description": "Relocates one message in data.mail.{slug} at the provider AND in the warehouse. The destination is named the way the PROVIDER models placement, and the two forms are not interchangeable: pass folder for IMAP and Microsoft (a mailbox path like 'INBOX/Archive', or a Graph folder id / well-known name like 'archive'), or add_labels / remove_labels for Gmail (which has labels, not folders — 'archive' on Gmail means remove_labels: ['INBOX']). Naming the wrong form for the provider is refused with MAIL_FOLDER_NOT_FOUND rather than translated, because a guessed nearest-folder is how mail ends up somewhere you did not ask for. ⚠ A MOVE CAN CHANGE THE MESSAGE'S record_id: IMAP re-keys on move and Microsoft mints a new id, so read record_id back from this step rather than reusing the one you passed in — rekeyed tells you whether it changed. On IMAP servers without UIDPLUS the move is confirmed but the new identity is unknowable; the local row is dropped and the destination folder's next sync re-ingests it, so record_id comes back empty with rekeyed: true. That is a success, not a failure. Requires a write-enrolled mailbox. Returns { record_id, is_read, is_flagged, folder, rekeyed }.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "mail",
      "warehouse",
      "write-back"
    ],
    "input": {
      "slug": null,
      "record_id": null,
      "folder": null,
      "add_labels": null,
      "remove_labels": null
    },
    "output": {
      "record_id": "record_id",
      "is_read": "is_read",
      "is_flagged": "is_flagged",
      "folder": "folder",
      "rekeyed": "rekeyed"
    },
    "writes": {
      "collection": "mail",
      "id_output_field": "record_id"
    }
  },
  {
    "slug": "mail-delete",
    "name": "Delete a mail message",
    "description": "Removes one message in data.mail.{slug} from the provider, then drops the warehouse row. Uses the provider's own REVERSIBLE delete gesture, never a hard purge: Gmail messages.trash (recoverable for 30 days), Microsoft Graph DELETE (files to Deleted Items), IMAP \\Deleted + EXPUNGE (whatever your server's trash behaviour is). Recovering the message afterwards is done in your mail client, not here. Provider first, warehouse second — if the provider refuses, the local row stays, because a warehouse missing a message that still exists is invisible to every recipe and re-ingests as NEW on the next sync, re-firing any watcher on that folder. Deleting also cascades locally: annotations and enrichments keyed to the message are removed with it. Address the message by record_id; requires a write-enrolled mailbox. Returns { deleted, record_id } — record_id echoes what was removed so provenance can name it after the row is gone.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "destructive",
    "tags": [
      "kernel",
      "mail",
      "warehouse",
      "write-back",
      "delete"
    ],
    "input": {
      "slug": null,
      "record_id": null
    },
    "output": {
      "deleted": "deleted",
      "record_id": "record_id"
    },
    "writes": {
      "collection": "mail",
      "id_output_field": "record_id"
    }
  },
  {
    "slug": "mail-get",
    "name": "Mail Get",
    "description": "Fetches a single mail record from the warehouse by record_id. Returns the full canonical mail JSON; missing records return { record: null }, or with missing: 'refuse' fail MAIL_MESSAGE_GONE, which an automation reports to the owner and keeps running past (a fail_on over the null is never reported). Symmetric with calendar-get — the load-record primitive recipes use when a mail-watcher trigger surfaces a record_id and the body wants to materialize {{step.record.*}} for downstream step.* refs (no nested templates required).",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "mail",
      "warehouse",
      "read"
    ],
    "input": {
      "slug": null,
      "record_id": null,
      "missing": null
    },
    "output": {
      "record": "record"
    }
  },
  {
    "slug": "mail-fact-get",
    "name": "Mail Fact Get",
    "description": "Fetches one mail-fact thing (a parcel, an order, a bill) with the facts it folds, or one fact with its thing, by id — a thing id such as the record_id of a mail_fact trigger event, or a fact id. Returns { thing, facts }: the thing's variables (null when no fact read one), complete and missing, and each fact with its variables, data and the email it came from (email.slug + email.record_id, for mail-get). An unknown id returns { thing: null, facts: [] }. Reading a fact needs the same access as reading mail.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "mail",
      "mail-fact",
      "warehouse",
      "read"
    ],
    "input": {
      "id": null
    },
    "output": {
      "thing": "thing",
      "facts": "facts"
    }
  },
  {
    "slug": "mail-fact-list",
    "name": "Mail Fact List",
    "description": "Lists mail-fact things (default) or the facts they fold, newest first. Filters, all optional: of ('things' | 'facts'), type (purchase, shipment, return_refund, reservation, bill, statement, subscription, pay_tax_document, lead, order_received, owner_request), state (things only), identity (things only, with type: the identity variables' values, e.g. { carrier, tracking_number } — matched as the fact stores them, so spacing and case do not matter), since (ms; things updated / facts whose email is dated on or after), limit (1-500, default 100). A malformed filter is refused, never dropped. Returns { records }.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "mail",
      "mail-fact",
      "warehouse",
      "list"
    ],
    "input": {
      "of": null,
      "type": null,
      "state": null,
      "identity": null,
      "since": null,
      "limit": null
    },
    "output": {
      "records": "records"
    }
  },
  {
    "slug": "mail-sent-reconcile",
    "name": "Reconcile one outbound send against provider source truth",
    "description": "Answers exactly one question: did the message you claimed at this reconciliation_id actually leave the building? It takes the reconciliation_id and NOTHING else. Core reads the claim mail-send durably wrote BEFORE it dispatched, derives the whole provider query from that row — recipient, subject, time window, and the attachment byte-proof — and asks the provider's Sent source truth. You cannot supply the recipient, the sender, the subject, the window, the provider evidence, the ambiguity reason, or the outcome: a caller who could author those could forge a match, and a forged match marks a document DELIVERED that was never sent. The claim settles on the provider's verdict, never on a status you name. NOTHING HERE AUTHORIZES A RESEND, INCLUDING not_found. Absent from the Sent folder is not the same as not sent — the provider may not have indexed it, the window can miss it, IMAP lags — so not_found and unavailable change nothing at all, and the claim stays exactly where a machine must not re-send it from. Only matched settles it (reconciled, pinning the provider message id), and contradictory evidence settles it ambiguous for a human. A settled claim never moves again, so repeated calls do not churn it. Re-sending an unresolved claim is a decision for the owner, not for a retry.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "mail",
      "reconciliation",
      "no-resend"
    ],
    "input": {
      "reconciliation_id": null
    },
    "output": {
      "status": "status",
      "settled": "settled",
      "provider_message_id": "provider_message_id",
      "sent_at": "sent_at",
      "ambiguity_reason": "ambiguity_reason",
      "scanned_candidates": "scanned_candidates"
    }
  },
  {
    "slug": "mail-send",
    "name": "Send mail",
    "description": "Send mail through a registered data.mail.<name> account. Recipe-author surface for direct mail deliverables (follow-up drafts, scheduled sends, recipe-output digests). The named sender account must be enrolled with send capability — IMAP+SMTP, gmail-api with the gmail.send scope, or microsoft-graph with Mail.Send. Body is text or html (single-format); cc / bcc / threading headers (in_reply_to / references) / reply_to all forward to the underlying provider. An optional bounded reconciliation_id is carried as X-Recued-Reconciliation-ID and indexed again on provider ingest for exact post-dispatch lookup. Supplying one opts into the no-resend fence: core durably CLAIMS the send BEFORE dispatching, so a crash or timeout mid-send leaves a record to reconcile against rather than a guess. It therefore IS an idempotency anchor — a message the provider acknowledged, or that provider source truth has confirmed, is never dispatched twice and returns already_sent. The price of that promise is that an attempt whose outcome was never learned is refused (MAIL_SEND_CLAIM_UNRESOLVED) rather than blindly repeated: re-sending might duplicate a message the customer already has, not re-sending might never send, and neither is safe to guess — resolve it with core.mail.sent.reconcile. Absence still never authorizes a resend. A send with more than one recipient cannot carry a reconciliation_id, because a single-recipient envelope match cannot prove a fan-out. Omit the id for ordinary retry semantics. Optional attachments are exact data.file record refs, independently admitted through the data-file-read policy boundary before their bytes leave the warehouse. Sender ≠ to runtime guard rejects mail-to-self in the to list (cc / bcc self is allowed for archival). Sent records show up in your warehouse Sent folder on the next inbound delta.",
    "author": "recued",
    "kind": "storage",
    "version": 2,
    "category": "action",
    "risk_tier": "write",
    "permission": "mail_send",
    "authority_args": [
      "sender_mail_instance",
      "to",
      "cc",
      "bcc",
      "reply_to",
      "in_reply_to",
      "references",
      "reconciliation_id",
      "attachments"
    ],
    "tags": [
      "kernel",
      "mail",
      "send",
      "warehouse",
      "write"
    ],
    "input": {
      "sender_mail_instance": null,
      "to": null,
      "cc": null,
      "bcc": null,
      "subject": null,
      "body": null,
      "body_format": "text",
      "in_reply_to": null,
      "references": null,
      "reply_to": null,
      "reconciliation_id": null,
      "attachments": null
    },
    "output": {
      "source_id": "source_id",
      "message_id": "message_id",
      "sent_at": "sent_at",
      "thread_id": "thread_id",
      "warnings": "warnings",
      "_id": "_id",
      "_collection": "_collection"
    }
  },
  {
    "slug": "notify-booking-visitor",
    "name": "Notify a booking's visitor",
    "description": "Tell the visitor behind a reception booking that their appointment changed (e.g. it was rescheduled) — server-side, without ever holding their email. Given booking_id (a data.booking row), the visitor's SEALED address is resolved INTERNALLY: the dispatcher follows the booking's own reception_record_id back to the reception submission row, decrypts ONLY the email, and sends — the recipient is never an argument, never reaches step state, and never appears in the output, so a recipe (or an AI step) can notify a booking's visitor with zero access to their PII. sender_mail_instance is a registered send-capable data.mail.<name> account (the owner's own sender — IMAP+SMTP, gmail.send, or Mail.Send); subject and body are the message (body_format text or html). Delivery routes through the same collection.mail.send path as mail-send, so the capability check, sender ≠ recipient guard, and mail_send audit row all fire — with the recipient list REDACTED from that audit row (D-210 audit finding 3b: the row records recipient_count, subject and message-id, never the sealed address; before the fix a one-recipient send always fell under the noise-redaction threshold and wrote it in plaintext to a durable row that travels with a backup). Returns { notified, reason }: notified:false with a coarse reason (not_a_reception_booking — the booking did not come from a visitor request, so there is nobody sealed behind it; booking_not_found; no_visitor_email — the visitor gave none) when there is nothing to send, and the address is never surfaced in any branch. This IS an irreversible external send: it lifts to the D-157 preflight gate, where the owner approves the notice bound to a specific booking (the raw email is deliberately not shown — it never left the substrate). Pair it with a booking-watcher reactive recipe to close the loop: the audit trail records that the owner moved the booking, this records that the visitor was told. Server-only: the visitor PII lives sealed in the warehouse.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "permission": "mail_send",
    "authority_args": [
      "booking_id",
      "sender_mail_instance"
    ],
    "tags": [
      "kernel",
      "reception",
      "mail",
      "send",
      "notify",
      "write"
    ],
    "input": {
      "booking_id": null,
      "sender_mail_instance": null,
      "subject": null,
      "body": null,
      "body_format": "text"
    },
    "output": {
      "notified": "notified",
      "reason": "reason"
    }
  },
  {
    "slug": "mail-document-reminder-send",
    "name": "Remind a client about missing documents, with an upload link",
    "description": "Email the client of one Client Document Intake request about the documents they still owe, with an upload link the server makes for this email. request is the request's record id; documents are the record ids of the missing documents the email names, 1 to 20, and the page behind the link lists exactly these. to must be the client email on that request. subject and body are plain text; write [new upload link] in the body where the link goes. The link is put in as the email leaves: this step never returns it and no run shows it, so do not promise to show or repeat it. It works for seven days; earlier links of the request keep working until their own end. upload_link is new, which is also what leaving it out means. Only when the owner gave you an upload link of their own: pass that as upload_link and write it in the body in place of [new upload link]; then no link is made. The same documents are asked for once while their link works: a repeat sends nothing, makes no link and answers already_sent with the first email's message_id, sent_at and link_ends_at. In the last 12 hours of a link, or after it, a repeat is a new reminder with a new link; an email with the owner's own link goes out once for each list of documents. Refused, with nothing sent, when the request is closed, a named document is no longer missing, all of them wait for the owner's look, or the server has no public address. MAIL_SEND_CLAIM_UNRESOLVED means nobody knows whether the last one went out: the owner has been asked, so do not retry before they answer. Call core.mail.document-reminder.status first, so the owner is not asked to approve a reminder that is not due.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "permission": "mail_send",
    "authority_args": [
      "request",
      "to",
      "sender_mail_instance"
    ],
    "tags": [
      "kernel",
      "mail",
      "send",
      "documents",
      "reminder",
      "write"
    ],
    "input": {
      "request": null,
      "to": null,
      "sender_mail_instance": null,
      "documents": null,
      "upload_link": null,
      "subject": null,
      "body": null
    },
    "output": {
      "message_id": "message_id",
      "sent_at": "sent_at",
      "already_sent": "already_sent",
      "link_ends_at": "link_ends_at"
    }
  },
  {
    "slug": "mail-document-reminder-status",
    "name": "Check whether a client needs a reminder about documents",
    "description": "Say whether a reminder about these missing documents of one Client Document Intake request is due, before core.mail.document-reminder.send. Takes the same request, documents and upload_link. already_sent is true when the client has a reminder of exactly these documents and its link still works; message_id, sent_at and link_ends_at then describe that email (link_ends_at is null when the owner gave the link). handed_in lists those of the named documents that the client has handed in: they wait for the owner's look, so leave them out of the email, and when it is all of them there is nothing to ask for. Takes up to 100 documents. Nothing is sent and no link is made.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "mail",
      "documents",
      "reminder",
      "read"
    ],
    "input": {
      "request": null,
      "documents": null,
      "upload_link": null
    },
    "output": {
      "already_sent": "already_sent",
      "handed_in": "handed_in",
      "message_id": "message_id",
      "sent_at": "sent_at",
      "link_ends_at": "link_ends_at"
    }
  },
  {
    "slug": "mail-thread-reader",
    "name": "Assemble a mail thread",
    "description": "Bundle every data.mail record sharing the same thread_id into a chronologically-sorted thread. Returns the messages array (oldest → newest by received_at), message_count, and first_at / last_at boundary timestamps. Bounded by max_messages (default 50) — older messages drop off the head when the thread exceeds the cap, so first_at reflects the bounded window's start, not the absolute thread start. Server-only: mail bodies live in the warehouse.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "mail",
      "warehouse",
      "thread",
      "read",
      "graph-builder"
    ],
    "input": {
      "slug": null,
      "thread_id": null,
      "max_messages": null
    },
    "output": {
      "messages": "messages",
      "message_count": "message_count",
      "first_at": "first_at",
      "last_at": "last_at"
    }
  },
  {
    "slug": "note-create",
    "name": "Create note",
    "description": "Create a note on the chosen Source. Default Source is the Recued built-in local Source; pass source_id explicitly to write anywhere else. last_user_action_at is stamped to now. Returns the canonical note record. Optional `container_names` names the destination container up front — a map from the Source's container dependency ref (the `dependency_ref` a container pick surfaces, e.g. `project` on Asana / `team` on Linear / `tasklist` on Google Tasks) to that container's name, `{ project: 'Roadmap' }` — so a caller that already knows the destination skips the ambiguous-container pick. A granted name that doesn't exist yet plans the container's creation for the owner to confirm; naming only disambiguates, so the write itself is still approval-gated. Optional idempotency_key switches to atomic create-or-reuse on one deterministic Recued-local id: a repeat with the same key returns the record it made (a deleted one is refused, not revived); it cannot route to a vendor Source.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "note",
      "work-entity",
      "write"
    ],
    "input": {
      "body": null,
      "idempotency_key": null,
      "title": null,
      "related_contact_ids": null,
      "related_calendar_event_ids": null,
      "related_mail_thread_ids": null,
      "related_project_ids": null,
      "source_id": null,
      "container_names": {}
    },
    "writes": {
      "collection": "note",
      "id_output_field": "note.id"
    },
    "output": {
      "note": "note"
    }
  },
  {
    "slug": "note-delete",
    "name": "Delete note",
    "description": "Tombstone (default) or hard-delete a note. Tombstoning preserves the row + access ledger; hard-delete cascades through the note_access_ledger. Returns { ok, id, tombstoned }.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "destructive",
    "tags": [
      "kernel",
      "note",
      "work-entity",
      "delete"
    ],
    "input": {
      "id": null,
      "tombstone": null
    },
    "writes": {
      "collection": "note",
      "id_output_field": "id"
    },
    "output": {
      "ok": "ok",
      "id": "id",
      "tombstoned": "tombstoned"
    }
  },
  {
    "slug": "note-update",
    "name": "Update note",
    "description": "Patch named fields on an existing note. last_user_action_at advances on every successful update (this counts as an explicit user edit). Source identity is inherited from the row.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "note",
      "work-entity",
      "write"
    ],
    "input": {
      "id": null,
      "body": null,
      "title": null,
      "related_contact_ids": null,
      "related_calendar_event_ids": null,
      "related_mail_thread_ids": null,
      "related_project_ids": null
    },
    "writes": {
      "collection": "note",
      "id_output_field": "note.id"
    },
    "output": {
      "note": "note"
    }
  },
  {
    "slug": "notification-send",
    "name": "Notification Send",
    "description": "Dispatches a rendered notification through one or more configured output channels (Slack DM, Telegram, email, in-app banner). Omitting `channels` reaches the owner on every channel they have set up, and in-app is always set up (D-312); recipes should set channels only when the user expressed a delivery preference. Channel implementations route via the existing remote-trigger config (Slack/Telegram/email — D-099) and the broadcast bus (in-app — D-121 Phase 6). Generic — alert recipes use this rather than channel-specific ingredients (slack-post, telegram-send, etc.) so channel choice stays in the recipe's config rather than its step graph. Returns delivery results per-channel: `delivered_to[]` for successful channels, `failed[]` for failures. `link_url` (renamed from `url` in the spec to avoid collision with the engine-locked HTTP routing key) carries an optional deep link surfaced alongside the body.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "read",
    "permission": "notification_send",
    "tags": [
      "kernel",
      "notification",
      "alert",
      "action"
    ],
    "input": {
      "channels": null,
      "text": null,
      "title": null,
      "link_url": null
    },
    "output": {
      "delivered_to": "delivered_to",
      "failed": "failed"
    }
  },
  {
    "slug": "work-entity-list",
    "name": "List native work entities",
    "description": "Recipe-callable polymorphic read over one native work-entity kind. Optional source_id scopes to one Source; parent_project_id is an exact task/project-only scope applied in storage before rows enter recipe state. Returns canonical tagged entities plus the full matching count before pagination.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "work-entity",
      "read",
      "list"
    ],
    "input": {
      "kind": null,
      "source_id": null,
      "sync_states": null,
      "include_deleted": false,
      "parent_project_id": null,
      "limit": null,
      "offset": null
    },
    "output": {
      "entities": "entities",
      "total": "total"
    }
  },
  {
    "slug": "work-entity-get",
    "name": "Get a native work entity",
    "description": "Recipe-callable by-id read over one native work-entity kind. Tombstoned and orphaned rows remain excluded by the resolver. Returns the canonical tagged entity or null and an explicit found flag.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "work-entity",
      "read",
      "get"
    ],
    "input": {
      "kind": null,
      "id": null
    },
    "output": {
      "entity": "entity",
      "found": "found"
    }
  },
  {
    "slug": "project-archive",
    "name": "Archive project",
    "description": "Move a project's state to 'archived'. Idempotent — re-archiving an already-archived project is a no-op (returns the unchanged record). Stamps updated_at on the row only when the state transition actually happens.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "project",
      "work-entity",
      "lifecycle"
    ],
    "input": {
      "id": null
    },
    "writes": {
      "collection": "project",
      "id_output_field": "project.id"
    },
    "output": {
      "project": "project"
    }
  },
  {
    "slug": "project-create",
    "name": "Create project",
    "description": "Create a project on the chosen Source. state defaults to 'active'; last_activity_at is stamped to now. parent_project_id is depth-checked (PROJECT_HIERARCHY_MAX_DEPTH = 3) and cycle-checked. Returns the canonical project record. Optional `container_names` names the destination container up front — a map from the Source's container dependency ref (the `dependency_ref` a container pick surfaces, e.g. `workspace` on Asana / `team` on Linear) to that container's name, `{ workspace: 'Acme' }` — so a caller that already knows the destination skips the ambiguous-container pick. A granted name that doesn't exist yet plans the container's creation for the owner to confirm; naming only disambiguates, so the write itself is still approval-gated. Optional idempotency_key switches to atomic create-or-reuse on one deterministic Recued-local id: a repeat with the same key returns the record it made (a deleted one is refused, not revived); it cannot route to a vendor Source.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "project",
      "work-entity",
      "write"
    ],
    "input": {
      "title": null,
      "idempotency_key": null,
      "description": null,
      "state": null,
      "target_completion_at": null,
      "related_contact_ids": null,
      "parent_project_id": null,
      "source_id": null,
      "container_names": {}
    },
    "writes": {
      "collection": "project",
      "id_output_field": "project.id"
    },
    "output": {
      "project": "project"
    }
  },
  {
    "slug": "project-update",
    "name": "Update project",
    "description": "Patch named fields on an existing project. parent_project_id changes are depth-checked + cycle-checked at write time. Source identity is inherited from the row.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "project",
      "work-entity",
      "write"
    ],
    "input": {
      "id": null,
      "title": null,
      "description": null,
      "state": null,
      "target_completion_at": null,
      "related_contact_ids": null,
      "parent_project_id": null
    },
    "writes": {
      "collection": "project",
      "id_output_field": "project.id"
    },
    "output": {
      "project": "project"
    }
  },
  {
    "slug": "booking-create",
    "name": "Create booking",
    "description": "Create a booking \u2014 the BUSINESS record for a reservation: who the customer is, when it is, what it is worth, and how it ended. The booking carries its OWN appointment time in `slot_start_at` / `slot_end_at` (epoch ms). A booking is NOT a calendar event and never appears in the calendar. Supply both slot fields or neither \u2014 a start without an end is refused. Omit both when the time is not agreed yet. Do NOT send a duration: it is `slot_end_at` minus `slot_start_at`. `lifecycle_state` defaults to 'confirmed' (a booking is normally created at the moment it is approved); use 'pending' only for a flow with a real pre-confirmation step. You CANNOT set the originating reception record — that provenance is written by the server when a reservation is approved, and is not an argument here. `monetary_value` is both `amount` (decimal string, scale 2) and `currency` (ISO 4217) or neither. Returns the canonical booking record. Optional idempotency_key switches to atomic create-or-reuse on one deterministic Recued-local id: a repeat with the same key returns the record it made (a deleted one is refused, not revived); it cannot route to a vendor Source.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "booking",
      "work-entity",
      "write"
    ],
    "input": {
      "title": null,
      "idempotency_key": null,
      "lifecycle_state": null,
      "slot_start_at": null,
      "slot_end_at": null,
      "monetary_value": null,
      "counterparty_contact_id": null,
      "source_id": null
    },
    "writes": {
      "collection": "booking",
      "id_output_field": "booking.id"
    },
    "output": {
      "booking": "booking"
    }
  },
  {
    "slug": "booking-update",
    "name": "Update booking",
    "description": "Patch named fields on an existing booking, including `lifecycle_state` \u2014 this is the ONLY lifecycle path; there are no separate cancel / complete ingredients. Moving to 'completed' / 'no_show' / 'cancelled' re-stamps `state_changed_at`; a metadata-only edit does NOT, so `state_changed_at` keeps meaning \"when this booking reached its current state\". To RESCHEDULE, send `slot_start_at` AND `slot_end_at` together (epoch ms) \u2014 this ingredient is how a booking moves in time, and there is no calendar event to update instead. Sending only one of the two is refused rather than half-applied: keeping the old end against a new start would silently change the booking's duration. `reception_record_id` is write-once provenance and is preserved. Omitted fields are preserved, not cleared.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "booking",
      "work-entity",
      "write"
    ],
    "input": {
      "id": null,
      "title": null,
      "lifecycle_state": null,
      "slot_start_at": null,
      "slot_end_at": null,
      "monetary_value": null,
      "counterparty_contact_id": null
    },
    "writes": {
      "collection": "booking",
      "id_output_field": "booking.id"
    },
    "output": {
      "booking": "booking"
    }
  },
  {
    "slug": "booking-delete",
    "name": "Delete booking",
    "description": "Tombstone (default) or hard-delete a booking. Prefer setting `lifecycle_state` to 'cancelled' via booking-update \u2014 a cancelled booking is a business fact worth keeping, and deleting the row discards the money and customer it recorded. Returns { ok, id, tombstoned }.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "destructive",
    "tags": [
      "kernel",
      "booking",
      "work-entity",
      "delete"
    ],
    "input": {
      "id": null,
      "tombstone": null
    },
    "writes": {
      "collection": "booking",
      "id_output_field": "id"
    },
    "output": {
      "ok": "ok",
      "id": "id",
      "tombstoned": "tombstoned"
    }
  },
  {
    slug: 'asset-create', name: 'Create asset', author: 'recued', kind: 'storage', version: 1,
    category: 'action', risk_tier: 'write', tags: ['kernel', 'asset', 'work-entity'],
    description: 'Create a durable asset with explicit extracted provenance. `class_id` names its type: call work.type first for the dates, readings and observations that type keeps. Any other field is refused, and so are rules and settings, because the type supplies them and its own reminders start at once. On an asset with no type, rules proposed by a recipe remain disabled until the owner confirms them. Identifying numbers are optional. Return the asset id; reading its fields requires separate read grants.',
    input: { name: null, class_id: null, source: null, source_id: null, idempotency_key: null,
      status: null, holder_contact: null, belongs_to: null, audience: null, sphere: null,
      document_number: null, serial_number: null, exact_address: null, dates: null,
      readings: null, observations: null, values: null, anchors: null, attributes: null,
      settings: null, rules: null, retirement: null },
    writes: { collection: 'asset', id_output_field: 'asset_id' }, output: { asset_id: 'asset_id' },
  },
  {
    slug: 'asset-update', name: 'Update asset', author: 'recued', kind: 'storage', version: 1,
    category: 'action', risk_tier: 'write', tags: ['kernel', 'asset', 'work-entity'],
    description: 'Patch typed asset facts with explicit extracted provenance. Owner and confirmed facts outrank extraction. Stable rule ids preserve occurrence identity; extracted rules never enable themselves. Return only the asset id.',
    input: { id: null, source: null, name: null, class_id: null, status: null,
      holder_contact: null, belongs_to: null, audience: null, sphere: null, sphere_override: null,
      document_number: null, serial_number: null, exact_address: null, dates: null,
      readings: null, observations: null, values: null, anchors: null, attributes: null,
      settings: null, rules: null, retirement: null },
    writes: { collection: 'asset', id_output_field: 'asset_id' }, output: { asset_id: 'asset_id' },
  },
  {
    slug: 'asset-delete', name: 'Delete asset', author: 'recued', kind: 'storage', version: 1,
    category: 'action', risk_tier: 'destructive', tags: ['kernel', 'asset', 'work-entity'],
    description: 'Delete an asset, its bound observations and linked projections. Its open occurrences are cancelled and file links are removed; source files remain in their original collections.',
    input: { id: null, tombstone: null }, writes: { collection: 'asset', id_output_field: 'id' },
    output: { ok: 'ok', id: 'id', tombstoned: 'tombstoned' },
  },
  {
    slug: 'situation-query', name: 'Read situation', author: 'recued', kind: 'storage', version: 1,
    category: 'data', risk_tier: 'read', tags: ['kernel', 'situation', 'read'],
    description: 'Read what is on for the owner on a day, over days or at a moment, ranked: calendar events, tasks, reminders, promises, bookings, birthdays, trips, renewals, and bills and reservations from email. `time` is "today", "tomorrow", "2026-11-05" or {"first_day","last_day"} with both included, on the owner\'s clock, or Unix ms. `day` says which day was read, `looked_at` what was read, `calendars` which are up to date, and `target_days` the pursuits whose target date is in it. Each source retains its own verb and data grant; contract spheres restrict every value and count. Returns actual what/when/where/who values, verdicts, reasons and evidence. Cannot request digest-only history or mutate anything.',
    input: { time: null, place: null, people: null, subjects: null, text: null, changed_since: null, limit_clusters: null, limit_items: null },
    output: { day: 'day', looked_at: 'looked_at', calendars: 'calendars', note: 'note', target_days: 'target_days', clusters: 'clusters', omitted: 'omitted', ambiguous: 'ambiguous' },
  },
  {
    slug: 'asset-observe', name: 'Record bound asset observations', author: 'recued', kind: 'storage', version: 1,
    category: 'data', risk_tier: 'read', tags: ['kernel', 'asset', 'observation'],
    description: 'An installed recipe records only the readings or conditions allowed by its binding. The server stamps source identity; this operation cannot change status, rules, owner facts, or another asset, and returns only changed field names.',
    input: { binding_id: null, readings: null, observations: null },
    output: { asset_id: 'asset_id', changed_fields: 'changed_fields' },
  },
  {
    "slug": "reception-materialize",
    "name": "Complete a reviewed reception submission",
    "description": "Internal kernel ingredient: the LOCAL dispatch target the Gateway routes a reception catalog op's `materialize` to on approve-resume (D-173 P1-dispatch). A reception core-pack op (reception-intake / reception-approval) is a catalog-form `approval_required` operation whose REST binding points at the local-only `https://reception.local` sentinel; the D-157 gate HOLDS it pending until the inbox approves, then the engine re-dispatches the gated op. The ingredient executor recognises the trusted reception-local surface dispatch and routes it here instead of an HTTP call, so completion runs in-process through runReceptionProjection. Entity targets write through their destination Source; `form_response` creates or verifies the mutable working destination while preserving its immutable sealed Reception evidence twin. This is a dispatch sink, not a recipe-callable capability: createIngredientExecutor rejects every direct manifest-loaded call to this slug and reaches the kernel adapter only from the post-gate surface-dispatch branch.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "reception",
      "materialize",
      "warehouse",
      "write"
    ],
    "input": {
      "top_tier_kind": null,
      "id": null,
      "title": null,
      "body": null,
      "metadata": null,
      "source_id": null,
      "contact_email": null,
      "contact_name": null,
      "promised_for_at": null,
      "reject_if_slot_past": null,
      "start_at": null,
      "notify_visitor": null,
      "duration_minutes": null,
      "timezone": null,
      "booking_request_id": null,
      "booking_binding": null,
      "is_all_day": null,
      "file_id": null
    },
    "output": {
      "top_tier_kind": "top_tier_kind",
      "target_id": "target_id"
    }
  },
  {
    "slug": "shared-compare-and-set",
    "name": "Compare and set a shared record",
    "description": "Atomically create or advance one revision-controlled data.shared.* record. NOTE (2026-09-15 census): zero recipe consumers, and that is the CORRECT number rather than a packaging failure — this is a RECONCILER primitive waiting for a workload, not a marker primitive. Of 2313 recipes, 169 write data.shared and 112 have the LIST+WRITE seen-mark shape, which cannot use this: a conflict FAILS the step and this ingredient never retries, so losing a benign race would fail the run, while a mark wants idempotent conflict-tolerant writes with no revision bookkeeping — shared-write already gives that. Only 6 recipes have the READ-then-WRITE shape this exists for, five of them one reconcile family, and NONE of the six is auto_run or trigger-driven, so none has a concurrent writer to protect against. Its TRIPWIRE — a reactive recipe doing read-modify-write on one data.shared record — was already crossed when it was set: the outbound follow-up watchers rewrote a thread's whole row from a list (found 2026-09-28). That was answered with shared-patch, which changes only the fields a writer names in one transaction; this stays for a writer whose decision rests on the whole record's revision. expected_revision null means create-if-absent and requires value.revision 0. A numeric expectation requires an existing row at that revision and value.revision exactly one higher. Values are inline-only and must serialize to at most 64 KiB, so a stale conflict never strands a pre-transaction blob. Conflicts fail the step with a typed conflict so a later reconciler can re-read source truth; this ingredient never spins or retries in-run.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "shared",
      "compare-and-set",
      "concurrency"
    ],
    "input": {
      "key": null,
      "expected_revision": null,
      "value": null
    },
    "output": {
      "ok": "ok",
      "key": "key",
      "revision": "revision",
      "created": "created",
      "bytes_written": "bytes_written"
    }
  },
  {
    "slug": "shared-patch",
    "name": "Patch a shared record",
    "description": "Change named top-level fields of one existing data.shared.* record atomically, leaving every other field as it is. set replaces each field it names and unset removes each field it names; the read and the write are one transaction, so two writers changing different fields of one record both keep their change, where reading the record and writing it back whole with shared-write keeps only the later copy. Optional match applies the patch only while each named field still holds that value (null matches an absent or null field) — for a change that is only right if the record has not moved on. Never creates a record: an absent key answers found:false and writes nothing, and a match that no longer holds answers applied:false and writes nothing; neither fails the step. The stored value must be an object and the record inline (at most 64 KiB, before and after); a revision-controlled key rejects with a typed conflict and must advance through shared-compare-and-set.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "shared",
      "patch",
      "concurrency"
    ],
    "input": {
      "key": null,
      "set": null,
      "unset": null,
      "match": null
    },
    "output": {
      "ok": "ok",
      "key": "key",
      "found": "found",
      "applied": "applied",
      "bytes_written": "bytes_written"
    }
  },
  {
    "slug": "shared-delete",
    "name": "Delete from shared store",
    "description": "Delete a single shared.* or data.shared.* record by key. Routing by key prefix matches shared-write. Returns ok:true whether or not the key existed. A revision-controlled data.shared.* row rejects with a typed conflict and remains intact; it can only advance through shared-compare-and-set.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "shared",
      "delete"
    ],
    "input": {
      "key": null
    },
    "output": {
      "ok": "ok",
      "key": "key"
    }
  },
  {
    "slug": "shared-delete-prefix",
    "name": "Delete shared records by prefix",
    "description": "Delete every shared.* or data.shared.* record whose key matches the given prefix. DESTRUCTIVE — approval-gated. Recipe authors should prefer narrow prefixes; the kernel does not attempt to prevent a `data.shared.` full-namespace wipe. If any matched data.shared.* row is revision-controlled, the operation reports a typed conflict and deletes nothing. Otherwise it returns the count of deleted records.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "destructive",
    "tags": [
      "kernel",
      "shared",
      "delete",
      "prefix"
    ],
    "input": {
      "prefix": null
    },
    "output": {
      "ok": "ok",
      "prefix": "prefix",
      "deleted": "deleted"
    }
  },
  {
    "slug": "shared-list",
    "name": "List shared records by prefix",
    "description": "Return every shared.* or data.shared.* record whose key starts with the given prefix. One entry per record — the caller walks the resulting array with a transform / foreach.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "shared",
      "list"
    ],
    "input": {
      "prefix": null
    },
    "output": {
      "entries": "entries"
    }
  },
  {
    "slug": "exchange-status",
    "name": "What happened to an exchange",
    "description": "Ask what became of a peer exchange, by the reference `output.exchange` handed back. Returns a DELIVERY state — `unknown` (nothing was sent), `awaiting` (sent, the peer has not answered yet, which is NOT a failure), `answered`, `undeliverable` with the reason it could not be delivered, or `unanswerable` (it DID reach them and they have told us they cannot reply — no answer is coming, and re-sending will not help). Derived from the runs already filed under the ref; it stores nothing of its own.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "exchange",
      "read"
    ],
    "input": {
      "exchange_ref": null,
      "callback_op": null
    },
    "output": {
      "ref": "ref",
      "status": "status",
      "kind": "kind",
      "reason": "reason",
      "runs": "runs"
    }
  },
  {
    "slug": "shared-read",
    "name": "Read one shared record by key",
    "description": "Return one exact shared.* or data.shared.* record by key. Use this when a recipe already knows the full key and should not pay a prefix list or full-text search cost. Missing keys return found:false.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "shared",
      "read"
    ],
    "input": {
      "key": null
    },
    "output": {
      "found": "found",
      "key": "key",
      "value": "value",
      "cas_revision": "cas_revision"
    }
  },
  {
    "slug": "shared-search",
    "name": "Full-text search across shared records",
    "description": "Run a SQLite FTS5 query against the shared store scoped to a key glob (`deal.*`) or exact key. Returns ranked matches with the record value inlined. Values larger than 64 KB (content-addressed-blob-backed) are NOT indexed — documented limit per the Phase A spec.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "shared",
      "search",
      "fts"
    ],
    "input": {
      "scope": null,
      "query": null
    },
    "output": {
      "matches": "matches"
    }
  },
  {
    "slug": "peer-ask",
    "name": "Ask a peer's owner a question",
    "description": "D-234 \u00a7 234.4 \u2014 put one question, with your own option set, to the OWNER of a peer server, and suspend this run until they answer. The peer must already have exposed the label you name or nothing is raised at all. No recipe runs on their side and they can read nothing of yours \u2014 the only thing that happens over there is a person seeing a question and choosing an answer. The run resumes on its own when they reply, or when the deadline you set passes: on_timeout 'stop' resumes with answered=false so the recipe can branch, 'wait' waits indefinitely and must be cancelled by hand. The step result is { answered, option?, note?, at, unanswered_because? } \u2014 answered=false is an ordinary outcome to branch on, not an error. `via` picks how it travels and defaults to 'direct': the server calls the peer's built-in ask door itself, so they install nothing and you are prompted once. Use 'recipe' only when the exchange goes through an installed peer-exchange pack on both sides. `deliver_to` says WHERE on the receiver the question lands and defaults to their built-in ask door \u2014 name one of your own installed peer operations instead to send it somewhere that acts on it rather than to a person's attention. It requires via 'recipe', because only that route checks the name against what you installed; naming a destination on the direct route is refused rather than ignored.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "peer",
      "ask"
    ],
    "input": {
      "connection": null,
      "label": null,
      "question": null,
      "options": null,
      "deadline_at": null,
      "on_timeout": null,
      "via": null,
      "deliver_to": null,
      "note_prompt": null,
      "body": null
    },
    "output": {
      "answered": "answered",
      "option": "option",
      "note": "note",
      "at": "at",
      "unanswered_because": "unanswered_because"
    }
  },
  {
    "slug": "shared-write",
    "name": "Write to shared store",
    "description": "Persist a value under a shared.* (cache tier, LRU+TTL) or data.shared.* (durable SQLite plus content-addressed blobs) key. The kernel routes by key prefix — cache keys go through the ext's local cache + peer broadcast; durable keys rpc to the paired recued-server. Returns bytes_written on success. A revision-controlled durable key rejects with a typed conflict and must advance through shared-compare-and-set. To change some fields of an existing record, use shared-patch: reading the record and writing it back whole overwrites whatever another writer changed in between.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "shared",
      "write"
    ],
    "input": {
      "key": null,
      "value": null,
      "ttl": null
    },
    "output": {
      "ok": "ok",
      "key": "key",
      "bytes_written": "bytes_written"
    }
  },
  {
    "slug": "task-create",
    "name": "Create task",
    "description": "Create a task on the chosen Source. Default Source is the Recued built-in local Source; pass source_id explicitly to write anywhere else. Connection-derived Sources require write_capable: true (set by the first-dispatch capability probe). Optional idempotency_key switches to atomic create-or-reuse on one deterministic Recued-local task id; it cannot route to a sticky or vendor Source. Returns the canonical task record stamped with _id + _collection. Optional `container_names` names the destination container up front — a map from the Source's container dependency ref (the `dependency_ref` a container pick surfaces, e.g. `project` on Asana / `team` on Linear / `tasklist` on Google Tasks) to that container's name, `{ project: 'Roadmap' }` — so a caller that already knows the destination skips the ambiguous-container pick. A granted name that doesn't exist yet plans the container's creation for the owner to confirm; naming only disambiguates, so the write itself is still approval-gated.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "task",
      "work-entity",
      "write"
    ],
    "input": {
      "title": null,
      "idempotency_key": null,
      "body": null,
      "due_at": null,
      "priority": null,
      "state": null,
      "progress": null,
      "done": null,
      "completed_at": null,
      "assigned_contact_id": null,
      "parent_calendar_event_id": null,
      "linked_mail_thread_id": null,
      "parent_project_id": null,
      "blocks_task_ids": null,
      "source_extension_blob": null,
      "source_id": null,
      "container_names": {}
    },
    "writes": {
      "collection": "task",
      "id_output_field": "task.id"
    },
    "output": {
      "task": "task"
    }
  },
  {
    "slug": "task-delete",
    "name": "Delete task",
    "description": "Tombstone (default) or hard-delete a task. Tombstoning preserves the row with sync_state: 'tombstoned' so cascade history + audit references resolve; hard-delete is escape-hatch only. Returns { ok, id, tombstoned }.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "destructive",
    "tags": [
      "kernel",
      "task",
      "work-entity",
      "delete"
    ],
    "input": {
      "id": null,
      "tombstone": null
    },
    "writes": {
      "collection": "task",
      "id_output_field": "id"
    },
    "output": {
      "ok": "ok",
      "id": "id",
      "tombstoned": "tombstoned"
    }
  },
  {
    "slug": "task-mark-done",
    "name": "Mark task done",
    "description": "Flip a task's done flag. Defaults to done: true with completed_at: now. Pass done: false to un-complete (rare — user-error correction). Returns the post-update canonical task record.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "task",
      "work-entity",
      "write"
    ],
    "input": {
      "id": null,
      "done": null,
      "completed_at": null
    },
    "writes": {
      "collection": "task",
      "id_output_field": "task.id"
    },
    "output": {
      "task": "task"
    }
  },
  {
    "slug": "reminder-create",
    "name": "Set a reminder",
    "description": "Sets one reminder for the owner: the server rings it once at `at` on every notification channel they set up, then keeps it 30 days as history. `text` is what to say, in the owner's words. `at` is an ISO 8601 date-time WITH its offset (2026-10-16T15:00:00-04:00) or epoch milliseconds; a time that has passed is refused. Returns the reminder and `when`, its time worded on the owner's clock, plus `quiet_hours_note` when the time falls in their quiet hours and it will ring when the window ends; `confirmation` is the two together, the line to show the owner. At most 200 reminders wait at once.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "read",
    "permission": "notification_send",
    "tags": [
      "kernel",
      "reminder",
      "notification",
      "action"
    ],
    "input": {
      "text": null,
      "at": null
    },
    "output": {
      "reminder": "reminder",
      "when": "when",
      "quiet_hours_note": "quiet_hours_note",
      "confirmation": "confirmation"
    }
  },
  {
    "slug": "reminder-list",
    "name": "List reminders",
    "description": "The owner's reminders still to ring, soonest first, each with `when`, its time worded on the owner's clock, and `count`, how many wait in all. `include_delivered: true` adds `delivered`, the ones that rang, were cancelled, or were skipped in the last 30 days.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "reminder",
      "notification"
    ],
    "input": {
      "include_delivered": null,
      "limit": null
    },
    "output": {
      "reminders": "reminders",
      "count": "count",
      "delivered": "delivered"
    }
  },
  {
    "slug": "reminder-update",
    "name": "Change a reminder",
    "description": "Changes a waiting reminder's `text`, its `at` (an ISO 8601 date-time with its offset, or epoch milliseconds), or both. A reminder that rang, was cancelled, or was skipped returns `updated: false` and `reason: not_pending`. An unknown id gives `reason: not_found`. Returns the reminder, its new `when`, and a `message` for the owner.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "reminder",
      "notification",
      "action"
    ],
    "input": {
      "reminder_id": null,
      "text": null,
      "at": null
    },
    "output": {
      "updated": "updated",
      "reason": "reason",
      "reminder": "reminder",
      "when": "when",
      "quiet_hours_note": "quiet_hours_note",
      "message": "message"
    }
  },
  {
    "slug": "reminder-cancel",
    "name": "Cancel a reminder",
    "description": "Withdraws a reminder still to ring, so it never rings; it is kept 30 days as history. A reminder already rung is not changed (`cancelled: false`, `reason: not_pending`); an unknown id gives `reason: not_found`. `message` says what happened, in a line for the owner.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "reminder",
      "notification",
      "action"
    ],
    "input": {
      "reminder_id": null
    },
    "output": {
      "cancelled": "cancelled",
      "reason": "reason",
      "reminder": "reminder",
      "message": "message"
    }
  },
  {
    "slug": "task-mark-reminder-fired",
    "name": "Mark a reminder delivered",
    "description": "A Recued reminder (a task whose source_extension_blob.kind is recued_reminder) reached the owner: move it from reminder_pending to reminder_fired, so it is no longer due. Nothing else of the task changes, and nothing happens to any other task: `marked: false` with `reason: 'not_due'` for one that is not a pending reminder, or `reason: 'vendor_task'` for a reminder kept in a vendor's tasks, whose state goes to the vendor through task-update. Read tier, so the unattended reminder notifier is not held for approval after the reminder was delivered.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "task",
      "work-entity",
      "reminder"
    ],
    "input": {
      "id": null
    },
    "writes": {
      "collection": "task",
      "id_output_field": "task.id"
    },
    "output": {
      "marked": "marked",
      "reason": "reason",
      "task": "task"
    }
  },
  {
    "slug": "task-update",
    "name": "Update task",
    "description": "Patch named fields on an existing task. Source identity is inherited from the row — updating across Sources is not supported (pin a default through Settings to switch Sources). `clear_due_at: true` removes the due date; a null `due_at` leaves it as it is. Returns the post-update canonical task record.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "action",
    "risk_tier": "write",
    "tags": [
      "kernel",
      "task",
      "work-entity",
      "write"
    ],
    "input": {
      "id": null,
      "title": null,
      "body": null,
      "due_at": null,
      "priority": null,
      "state": null,
      "progress": null,
      "assigned_contact_id": null,
      "parent_calendar_event_id": null,
      "linked_mail_thread_id": null,
      "parent_project_id": null,
      "blocks_task_ids": null,
      "source_extension_blob": null,
      "clear_due_at": null
    },
    "writes": {
      "collection": "task",
      "id_output_field": "task.id"
    },
    "output": {
      "task": "task"
    }
  },
  {
    "slug": "time-relative-watcher",
    "name": "Time-Relative Watcher",
    "description": "Fires when wall-clock time crosses a declared offset relative to a field on a warehouse record. Generic temporal anchor — drives meeting reminders, deadline alerts, renewal nudges, follow-up windows. Contacts and yearly dates are unsupported. Each boundary (anchor_field + offset) fires once, and only if it crossed after the recipe started watching (with an hour's grace), so installing it does not replay the past. If the record's date moves after a boundary fired, that boundary fires again at the new date when it falls after the earlier fire and crossed within the hour: a meeting moved from 10:00 to 15:00 gets its \"30 minutes before\" again at 14:30, and one moved earlier does not. Every instance of the collection is watched unless `instance` names one (a calendar's name under Connections). Per-fire output surfaces `fired` + `trigger_record_id` + `trigger_record` + `trigger_offset`, and `trigger_instance`, the instance the record is in, so the recipe body can branch on which boundary fired and read the record's details from the right calendar. Lives inside `trigger_steps` of an `auto_run` recipe.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "watcher",
      "time",
      "trigger"
    ],
    "input": {
      "collection": null,
      "instance": null,
      "anchor_field": null,
      "offsets": null,
      "filter": null
    },
    "output": {
      "should_run": "should_run",
      "fired": "fired",
      "trigger_record_id": "trigger_record_id",
      "trigger_record": "trigger_record",
      "trigger_offset": "trigger_offset",
      "anchor_at": "anchor_at",
      "trigger_instance": "trigger_instance"
    }
  },
  {
    "slug": "time-watcher",
    "name": "Time Watcher",
    "description": "Time gate for a timer recipe's trigger_steps: `should_run: true` when now is inside the declared window (optional `weekdays`, 0 or 7 = Sunday; optional `start_hour` / `end_hour`), on the server's time zone. Every check inside the window runs the recipe: an hourly timer with an 8-10 window runs it twice. For a daily message or report add `once_a_day: true`: the recipe then runs once on each of those days, a run that failed is tried again at the next check in the window, and when the computer slept through the window it runs later the same day. AND-combined with the other trigger steps, so a data watcher stays quiet outside the window.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "watcher",
      "time",
      "trigger"
    ],
    "input": {
      "weekdays": null,
      "start_hour": null,
      "end_hour": null,
      "once_a_day": null
    },
    "output": {
      "should_run": "should_run"
    }
  },
  {
    "slug": "timeline-read",
    "name": "Read an entity's timeline",
    "description": "Recipe-side access to data.timeline(entity) — assembles a chronological feed of mail / calendar / contact / annotation / memory rows hanging off a single warehouse entity. Same primitive that MCP exposes; surfacing it inside recipes lets extraction recipes read prior context (existing annotations, neighbouring mail, prior backfill activity) before deciding whether to write. `entity` is a combined `<collection>:<id>` string. `axis` defaults to `event` (sort by underlying real-world date, COALESCE(event_at, ts)); `ingestion` flips to wall-clock-recorded order. Cursor pagination via the opaque `cursor` token. Channel-isolated from MCP per the channel invariant — same SELECT, separate dispatcher.",
    "author": "recued",
    "kind": "storage",
    "version": 1,
    "category": "data",
    "risk_tier": "read",
    "tags": [
      "kernel",
      "memory",
      "timeline",
      "read",
      "graph-builder"
    ],
    "input": {
      "entity": null,
      "axis": null,
      "since": null,
      "until": null,
      "limit": null,
      "cursor": null
    },
    "output": {
      "entries": "entries",
      "next_cursor": "next_cursor"
    }
  }
];

export const KERNEL_MANIFESTS = MANIFESTS as unknown as IngredientManifest[];

export const KERNEL_MANIFEST_SLUGS: ReadonlySet<string> = new Set(
  KERNEL_MANIFESTS.map((m) => m.slug),
);
