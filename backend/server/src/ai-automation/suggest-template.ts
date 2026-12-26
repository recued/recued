import {
  validBookingDays, CASE_STEP_LABELS, isCaseMilestone, isPlaybookTemplate, PLAYBOOK_TEMPLATES, RpcError,
  type TemplateRequest, type TemplateSuggestion,
} from '@recued/contracts';
import { AI_AUTOMATION_RATING_MANIFEST, ratingModelPin } from './rating.js';
import type { MailFactAiCall } from '../mail-facts/ai-pass.js';

export const TEMPLATE_MANIFEST = {
  ...AI_AUTOMATION_RATING_MANIFEST, slug: 'recued-suggest-playbook',
  name: 'Suggest an automation template', description: 'Choose an editable starting point from a description.',
};

export const suggestTemplate = async (call: MailFactAiCall, input: TemplateRequest): Promise<TemplateSuggestion> => {
  let body: unknown;
  try {
    body = await call({
      'llm.system_prompt': 'Select the closest email automation for the user’s goal. Return one JSON object. '
        + 'Use kind from ' + JSON.stringify(PLAYBOOK_TEMPLATES)
        + '. Set weekdays to true only for an explicit weekday restriction on appointments. '
        + 'For explicit booking days use days, a list of allowed ISO weekdays, Monday=1 through Sunday=7. Exclude every day the owner rules out. '
        + 'For afternoons only set afternoons to true. Never assume days or hours. '
        + 'For support when replies must remain drafts or the owner rules out sending, set draft_only to true. '
        + 'If the owner explicitly wants an alert, set alert to one key from ' + JSON.stringify(CASE_STEP_LABELS)
        + '. Omit other fields. If none fit return {}. You cannot start work or grant permissions.',
      'llm.prompt': JSON.stringify({ user_message: input.description, prior_tool_calls: [] }),
      'llm.output_format': 'json', ...ratingModelPin(input.model),
    }, { timeout_ms: 25_000 });
    if (typeof body === 'string') body = JSON.parse(body);
  } catch {
    throw new RpcError('bad_request', 'The AI could not suggest a template. Try again or choose one below.', 400);
  }
  if (!body || typeof body !== 'object' || !('kind' in body) || !isPlaybookTemplate(body.kind)) {
    throw new RpcError('bad_request', 'No matching email template was found. Choose one below or start from scratch.', 400);
  }
  if ('days' in body && !validBookingDays(body.days))
    throw new RpcError('bad_request', 'Choose the appointment days in the template.', 400);
  return { kind: body.kind,
    ...(body.kind === 'support' && 'draft_only' in body && body.draft_only === true && { draft_only: true as const }),
    ...(body.kind === 'booking' && 'days' in body && validBookingDays(body.days) && { days: body.days }),
    ...(body.kind === 'booking' && 'afternoons' in body && body.afternoons === true && { afternoons: true as const }),
    ...(body.kind === 'booking' && 'weekdays' in body && body.weekdays === true && { weekdays: true as const }),
    ...('alert' in body && isCaseMilestone(body.alert) && { alert: body.alert }),
  };
};
