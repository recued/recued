import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ReceptionAccessAction, ReceptionAccessOutcome } from '@recued/contracts';
import { type ReceptionBookingIntake, RECEPTION_BOOKING_INTAKE_PATH } from '../booking-intake.js';
import { writeHtmlResponse, type createIntakeFormPacketHandler, type createIntakeFormSubmitHandler } from './intake-form.js';
import { renderIntakeFormErrorHtml, renderIntakeFormSuccessHtml } from './intake-form-render.js';

export const createBookingIntakeHandler = (deps: {
  intake: ReceptionBookingIntake;
  get: ReturnType<typeof createIntakeFormPacketHandler>;
  submit: ReturnType<typeof createIntakeFormSubmitHandler>;
  sourceIpHash(req: IncomingMessage, endpointId: string): string;
}) => async (req: IncomingMessage, res: ServerResponse): Promise<{
  action_taken: ReceptionAccessAction; outcome: ReceptionAccessOutcome;
}> => {
  const action_taken = req.method === 'POST' ? 'submit' : 'view';
  const write = (status: number, body: string) => {
    req.resume();
    writeHtmlResponse(res, body, status);
    return { action_taken, outcome: status < 400 ? 'ok' : 'rejected' } as const;
  };
  const message = (status: number, heading: string, message: string) =>
    write(status, renderIntakeFormErrorHtml({ display_name: 'Pre-appointment form', heading, message }));
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('allow', 'GET, POST');
    return message(405, 'Method not allowed', 'Open your intake link to continue.');
  }
  const pathname = (req.url ?? '').split('?')[0] ?? '';
  const secret = pathname.startsWith(`${RECEPTION_BOOKING_INTAKE_PATH}/`)
    ? pathname.slice(RECEPTION_BOOKING_INTAKE_PATH.length + 1) : '';
  const resolved = deps.intake.open(secret);
  if (resolved.state !== 'ready') {
    switch (resolved.state) {
      case 'unavailable': return message(404, 'Intake unavailable', 'Ask the appointment organizer for help.');
      case 'closed': return message(410, 'Intake closed', 'This appointment can no longer accept answers.');
      case 'pending': return message(req.method === 'GET' ? 200 : 409, 'Awaiting confirmation',
        'Keep this link and return after your appointment is confirmed.');
      case 'received': return write(200, renderIntakeFormSuccessHtml({
        display_name: 'Pre-appointment form', success_message: 'We already received your answers for this appointment.',
      }));
    }
  }

  const { endpoint, access } = resolved;
  const context = { kind: 'intake_form_packet', endpoint_id: endpoint.endpoint_id,
    ...(endpoint.expires_at === null ? {} : { expires_at: endpoint.expires_at }) } as const;
  if (req.method === 'GET') await deps.get(req, res, context, access);
  else await deps.submit(req, res, context, deps.sourceIpHash(req, endpoint.endpoint_id), access);
  return { action_taken, outcome: res.statusCode < 400 ? 'ok' : 'rejected' };
};
