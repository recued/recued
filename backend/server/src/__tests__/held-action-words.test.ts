/** 2026-12-25 — what becomes of an action the owner said yes to, in words for a person.
 *
 *  The notice after a yes shows the receipt's own sentence (`status_message`). About eighty of them were written for
 *  whoever wrote the server: "Trusted upload telemetry did not reconcile with the approved request bound", "The peer
 *  exchange could not be durably handed off". An AI and an AI app read the same sentence, so none says "you" of who did
 *  what. The list is read off the source, so a new sentence is held to it too. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { approvedCallWords } from '../approved-call-words.js';

const SRC = fileURLToPath(new URL('..', import.meta.url));
/** Words for the parts of the server, which no person has met. */
const ENGINE = /\b(dispatch\w*|providers?|hand-?offs?|handed off|checkpoints?|durabl[ey]|peers?|operations?|telemetry|invocations?|carriers?|foreach|anchor|terminal|reconcil\w*|authenticated|integrity|consumed|receipts?|raw|resum\w+|bearer|MCP|contract snapshot|in doubt)\b/iu;

/** Every sentence the source gives a `status_message`, with where it stands. */
const sentences = (): Array<{ at: string; text: string }> => {
  const found: Array<{ at: string; text: string }> = [];
  for (const name of readdirSync(SRC, { recursive: true, encoding: 'utf8' })) {
    if (!name.endsWith('.ts') || name.includes('__tests__')) continue;
    const text = readFileSync(join(SRC, name), 'utf8');
    if (!text.includes('status_message')) continue;
    const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
    const literals = (node: ts.Node): void => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) said(node, node.text);
      else if (ts.isTemplateExpression(node)) said(node, [node.head.text, ...node.templateSpans.map(span => `…${span.literal.text}`)].join(''));
      else ts.forEachChild(node, literals);
    };
    const said = (node: ts.Node, words: string): void => {
      if (/\s/u.test(words)) found.push({ at: `${name}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`, text: words });
    };
    const walk = (node: ts.Node): void => {
      if (ts.isPropertyAssignment(node) && node.name.getText() === 'status_message') literals(node.initializer);
      if (ts.isCallExpression(node) && /\.(markDispatching|markAwaiting|markUncertain)$/u.test(node.expression.getText())) node.arguments.forEach(literals);
      ts.forEachChild(node, walk);
    };
    walk(file);
  }
  return found;
};

describe('what became of an action the owner said yes to', () => {
  it('is said without one word for a part of the server', () => {
    const said = sentences();
    // The list is read: a scan that finds nothing would hold nothing.
    expect(said.length).toBeGreaterThan(80);
    expect(said.map(row => row.text)).toContain('Recued cannot tell whether it went through. Check Logs before you try again.');
    expect(said.filter(row => ENGINE.test(row.text)).map(row => `${row.at} ${row.text}`)).toEqual([]);
  });
});

describe('a call approved and then not done', () => {
  const failed = (code: string, message: string) => approvedCallWords({ kind: 'failed', code, message });
  it('says why in words for the owner, whatever the server calls it', () => {
    expect(failed('bearer_missing', "Fresh MCP authority denied the approved operation: bearer 'mcp_1' no longer exists"))
      .toBe('The access of whoever asked for it has ended, so it was not done.');
    expect(failed('contract_policy_denied', 'Contract policy denied the approved operation during resume: cap')).toBe('It is no longer allowed, so it was not done.');
    expect(failed('seller_not_a_customer', 'Seller-customer admission no longer permits this approved operation.')).toBe('It is no longer allowed, so it was not done.');
    expect(failed('operation_identity_drift', 'The operation identity changed while approval was pending; the stale approval was not used.'))
      .toBe('What it would run has changed since the yes, so it was not done. It has to be asked for again.');
    expect(approvedCallWords({ kind: 'in_doubt', code: 'raw_op_dispatch_in_doubt', message: 'The provider dispatch failed after the durable checkpoint was claimed.' }))
      .toBe('Recued cannot tell whether it went through. Check Logs before you try again.');
  });

  it('keeps what an app or a record says of itself, and a goal that is over', () => {
    expect(failed('refused_by_app', 'It was not done: Unpublish it before deleting.')).toBe('It was not done: Unpublish it before deleting.');
    expect(failed('contract_unavailable', 'Fresh MCP authority denied the approved operation: Recued does not work on the goal it was asked for any more.'))
      .toBe('Recued does not work on the goal it was asked for any more. It was not done.');
    expect(failed('some_new_code', 'The calendar is read only')).toBe('The calendar is read only.');
    // A bare code is no reason.
    expect(failed('some_new_code', 'not_found')).toBe('It failed, and no reason was given.');
  });
});
