/** Real MIME fixture shared by source, watch and browser contract tests. */
export const deliveryReportMime = (options: {
  id?: string; at?: number; originalId?: string; originalFrom?: string; originalTo?: string;
  originalCc?: string; finalRecipient?: string; action?: string; status?: string;
  reason?: string; extraStatus?: string[]; returnedType?: string; to?: string;
} = {}): Buffer => Buffer.from([
  'Received: from relay.example.test by mx.example.test', 'Received: from sender.example.test by relay.example.test',
  'From: Mail Delivery System <mailer-daemon@example.test>', `To: ${options.to ?? 'owner@example.test'}`,
  'Subject: Delivery Status Notification (Failure)', `Message-ID: <${options.id ?? 'failure'}@reports.example.test>`,
  `Date: ${new Date(options.at ?? Date.parse('2026-11-23T18:00:00Z')).toUTCString()}`,
  'Return-Path: <>', 'MIME-Version: 1.0', 'Content-Type: multipart/report; report-type=delivery-status; boundary="dsn-boundary"', '',
  '--dsn-boundary', 'Content-Type: text/plain; charset=utf-8', '', 'This is a delivery report. Your message could not be delivered.',
  '--dsn-boundary', 'Content-Type: message/delivery-status', '', 'Reporting-MTA: dns; mx.example.test', '',
  `Final-Recipient: rfc822; ${options.finalRecipient ?? 'alex@example.test'}`, `Action: ${options.action ?? 'failed'}`,
  `Status: ${options.status ?? '5.1.1'}`, `Diagnostic-Code: smtp; ${options.reason ?? '550 5.1.1 No such user'}`, ...options.extraStatus ?? [], '',
  '--dsn-boundary', `Content-Type: ${options.returnedType ?? 'text/rfc822-headers'}`, '',
  `Message-ID: <${options.originalId ?? 'sent-1@example.test'}>`, `From: ${options.originalFrom ?? 'Owner <owner@example.test>'}`,
  `To: ${options.originalTo ?? 'Alex <alex@example.test>'}`, ...(options.originalCc === '' ? [] : [`Cc: ${options.originalCc ?? 'Copy <copy@example.test>'}`]),
  ...(options.returnedType === 'message/rfc822' ? ['', 'Original message body.'] : []), '', '--dsn-boundary--', '',
].join('\r\n'));

/** The report Gmail itself sends, as one arrived on 2026-12-23 (its addresses, ids and signatures replaced): what a person
 *  reads is formatted and holds a picture, and its Return-Path stands in it twice. */
export const gmailDeliveryReportMime = (options: {
  id?: string; originalId?: string; originalFrom?: string; to?: string; finalRecipient?: string; returnPath?: string; readByAPerson?: readonly string[]; date?: string;
} = {}): Buffer => {
  const recipient = options.finalRecipient ?? 'accounts@gym.example.test'; const original = `<${options.originalId ?? 'CAsent=1P=dw@mail.example.test'}>`;
  const domain = recipient.slice(recipient.indexOf('@') + 1); const why = `DNS Error: DNS type 'mx' lookup of ${domain} responded with code NXDOMAIN`;
  return Buffer.from([
    `Delivered-To: ${options.to ?? 'owner@example.test'}`, 'Received: by 2002:a05:6400:8605:b0:2e8:1b03:4528 with SMTP id pi5csp1;', '        Wed, 23 Dec 2026 13:09:17 -0800 (PST)',
    'ARC-Seal: i=1; a=rsa-sha256; t=1798060157; cv=none;', '        d=google.com; s=arc-20260327;', '        b=c2VhbA==', 'Return-Path: <>',
    'Received: from mail-sor-f69.example.test (mail-sor-f69.example.test. [203.0.113.69])', '        by mx.example.test with SMTPS id a640c23a62f3a;', '        Wed, 23 Dec 2026 13:09:17 -0800 (PST)',
    'Content-Type: multipart/report; boundary="000000000000f4e3"; report-type=delivery-status', `To: ${options.to ?? 'owner@example.test'}`,
    'Received: by 2002:a17:907:f496:b0:c52:4eb6:3a76 with SMTP id', ' a640c23a62f3a-c59.24; Wed, 23 Dec 2026 13:09:17 -0800 (PST)', `Return-Path: ${options.returnPath ?? '<>'}`,
    'Auto-Submitted: auto-replied', `Message-ID: <${options.id ?? 'gmail-failure'}.GMR@mx.example.test>`, `Date: ${options.date ?? 'Wed, 23 Dec 2026 13:09:17 -0800 (PST)'}`,
    'From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>', 'Subject: Delivery Status Notification (Failure)', `References: <question@example.test> ${original}`, `In-Reply-To: ${original}`,
    `X-Failed-Recipients: ${recipient}`, '',
    '--000000000000f4e3', ...options.readByAPerson ?? [
      'Content-Type: multipart/related; boundary="000000000000f4ee"', '', '--000000000000f4ee', 'Content-Type: multipart/alternative; boundary="000000000000f4ef"', '',
      '--000000000000f4ef', 'Content-Type: text/plain; charset="UTF-8"', '', '', '** Address not found **', '', `Your message wasn't delivered to ${recipient} because the domain ${domain} couldn't be found.`, '',
      '--000000000000f4ef', 'Content-Type: text/html; charset="UTF-8"', '', '', `<html><body><img src="cid:icon.png"><p>Your message wasn't delivered to <b>${recipient}</b></p></body></html>`, '',
      '--000000000000f4ef--', '--000000000000f4ee', 'Content-Type: image/png; name="icon.png"', 'Content-Disposition: attachment; filename="icon.png"', 'Content-Transfer-Encoding: base64',
      'Content-ID: <icon.png>', '', 'iVBORw0KGgo=', '--000000000000f4ee--'],
    '--000000000000f4e3', 'Content-Type: message/delivery-status', '', 'Reporting-MTA: dns; googlemail.com', 'Arrival-Date: Wed, 23 Dec 2026 13:09:16 -0800 (PST)', `X-Original-Message-ID: ${original}`, '',
    `Final-Recipient: rfc822; ${recipient}`, 'Action: failed', 'Status: 5.1.2', `Diagnostic-Code: smtp; ${why}`, ` Domain name not found: ${domain}`, 'Last-Attempt-Date: Wed, 23 Dec 2026 13:09:17 -0800 (PST)', '',
    '--000000000000f4e3', 'Content-Type: text/rfc822-headers', '', 'ARC-Seal: i=1; a=rsa-sha256; t=1798060157; cv=none;', '        d=google.com; s=arc-20260327;', '        b=c2VhbA==',
    'DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed;', '        d=example.test; s=20260707;', '        b=c2lnbg==', 'Received: by 2002:a17:907:3e2a:b0:c59 with SMTP id hp42;', '        Wed, 23 Dec 2026 13:09:16 -0800 (PST)',
    'MIME-Version: 1.0', 'In-Reply-To: <question@example.test>', 'References: <question@example.test>', `From: ${options.originalFrom ?? 'owner@example.test'}`, 'Date: Wed, 23 Dec 2026 13:09:15 -0800',
    `Message-ID: ${original}`, 'Subject: Re: More locker plates in spring', `To: ${recipient}`, 'Content-Type: text/plain; charset="UTF-8"', '', '--000000000000f4e3--', '',
  ].join('\r\n'));
};
