/** D-410 ruling 16, part 2 — the evidence of the owner's own checks that is not a pack's read (spec §3.8): mail facts,
 *  the approvals a firm on paper and email gives by email; and (part 5) a recipe that only reads, its output compared
 *  (`readRecipe`, below).
 *
 *  A check names a fact type, who may vouch (addresses the owner names, their own people), and which thing the call is
 *  about (the type's identity, from the call's own values). The reader finds that thing's facts in D-315's store,
 *  newest first, keeps those whose email came from one of the people named, and says of each why it cannot vouch,
 *  whatever it says, when it cannot:
 *  - its email's sender did not pass authentication, read when the mail was stored, with the checker pinned (D-410 §2;
 *    D-315 checks no sender, its ruling 3): anyone can type a colleague's address in From;
 *  - it came from the owner's own mailbox, which Recued sends as, or was sent automatically (nothing Recued made
 *    vouches);
 *  - it came from the one the action is for (nobody vouches for an action toward themselves);
 *  - the AI read a value the check compares (only values read by rule vouch).
 *  A fact still waiting for the AI is not read yet. The gate compares what is left, and binds the one that vouches. */
import {
  aiAutomationAddressOf, argAtPath, sameRoleValue,
  type MailFact, type MailFactEmailRef, type OwnerCheckPiece, type OwnerCheckSource, type OwnerCheckSourceRead,
  type OwnerCheckSourceReader,
} from '@recued/contracts';

/** What the reader needs of an email a fact came from, as the mail collection's row keeps it. */
export interface OwnerCheckMailSeen {
  readonly from: string;
  /** Its stored sender check (`storedSenderCheck`): pass only when the receiving server's own stamp says so. */
  readonly sender_check: 'pass' | 'fail' | 'unknown';
  /** The address of the mailbox it came to. */
  readonly mailbox_address?: string;
  /** Sent automatically (an auto-reply, a bulk sender), not by a person. */
  readonly automatic?: boolean;
}

/** D-410 ruling 16, part 5 — what a check's recipe showed: its output sections, or why it showed none. */
export type OwnerCheckRecipeRun =
  | { readonly sections: ReadonlyArray<{ readonly label?: string; readonly data: unknown }> }
  | { readonly unreadable: string };

export interface OwnerCheckSourceDeps {
  /** The facts of the thing an identity names, of one type; absent on a server that keeps no mail facts. */
  readonly findFacts?: (type: string, identity: Readonly<Record<string, string>>) => readonly MailFact[];
  readonly readMail: (ref: MailFactEmailRef) => OwnerCheckMailSeen | null;
  /** D-410 ruling 16, part 5 — run a check's recipe as the owner's own run, every read fresh, only as it was proven
   *  (its hash). Absent: this server runs no recipe for a check. */
  readonly runRecipe?: (input: {
    readonly recipe_id: string; readonly config: Readonly<Record<string, unknown>>; readonly recipe_hash: string;
  }) => Promise<OwnerCheckRecipeRun>;
}

/** D-410 ruling 16, part 5 — a recipe's output as a check's evidence: its settings from the call's values (or the
 *  owner's written ones), run as it was proven, and the one output the check names. One piece, named by the check's
 *  path into it, or by nothing for a check that may vouch at every read. */
const readRecipe = async (
  deps: OwnerCheckSourceDeps, source: Extract<OwnerCheckSource, { kind: 'recipe' }>, args: Readonly<Record<string, unknown>>,
): Promise<OwnerCheckSourceRead> => {
  if (deps.runRecipe === undefined) return { unreadable: 'this server runs no recipe for a check' };
  if (source.recipe_hash === undefined) return { unreadable: 'its recipe was never proven for it: write the check again' };
  const config: Record<string, unknown> = {};
  for (const [setting, from] of Object.entries(source.config)) {
    if (typeof from !== 'string') { config[setting] = from.value; continue; }
    const value = argAtPath(args, from);
    // A call that does not give a value its recipe needs has no evidence read for it.
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
      return { unreadable: `the call gives no "${from}" for its recipe's ${setting}` };
    }
    config[setting] = value;
  }
  const ran = await deps.runRecipe({ recipe_id: source.recipe_id, config, recipe_hash: source.recipe_hash });
  if ('unreadable' in ran) return ran;
  const named = ran.sections.filter((section) => section.label === source.section);
  if (named.length !== 1) {
    return { unreadable: named.length === 0 ? `its recipe showed no "${source.section}"`
      : `its recipe showed "${source.section}" ${named.length} times` };
  }
  const data = named[0]!.data;
  if (data === null || typeof data !== 'object') return { unreadable: `its recipe's "${source.section}" holds no record` };
  return { pieces: [{ record: data as Readonly<Record<string, unknown>> }] };
};

export const createOwnerCheckSourceReader = (deps: OwnerCheckSourceDeps): OwnerCheckSourceReader =>
  async ({ source, args, counterparty, compares }) => {
    if (source.kind === 'recipe') return readRecipe(deps, source, args);
    if (source.kind !== 'mail_fact') return { unreadable: 'Recued cannot read this kind of evidence yet' };
    if (deps.findFacts === undefined) return { unreadable: 'this server keeps no mail facts' };
    const identity: Record<string, string> = {};
    for (const [variable, from] of Object.entries(source.identity)) {
      const value = typeof from === 'string' ? argAtPath(args, from) : from.value;
      // A call that does not name its thing has no email about it.
      if (typeof value !== 'string' && typeof value !== 'number') return { pieces: [] };
      identity[variable] = String(value);
    }
    const allowed = new Set(source.from.map((address) => address.trim().toLowerCase()));
    const facts = [...deps.findFacts(source.type, identity)]
      .filter((fact) => fact.type === source.type)
      .sort((a, b) => b.email_at - a.email_at || b.created_at - a.created_at);
    const seen = new Set<string>();
    const pieces: OwnerCheckPiece[] = [];
    for (const fact of facts) {
      if (seen.has(fact.fact_id) || fact.ai?.state === 'waiting') continue;
      seen.add(fact.fact_id);
      const mail = deps.readMail(fact.email);
      // An email no longer kept vouches for nothing; one from anyone the check does not name is not its evidence.
      if (mail === null) continue;
      const sender = aiAutomationAddressOf(mail.from);
      if (!allowed.has(sender)) continue;
      const own = mail.mailbox_address !== undefined && aiAutomationAddressOf(mail.mailbox_address) === sender;
      const cannot = mail.sender_check !== 'pass' ? 'its email\'s sender did not pass authentication'
        : own ? 'it came from your own mailbox, which Recued sends as'
          : mail.automatic === true ? 'it was sent automatically, not by a person'
            : counterparty.some((value) => sameRoleValue(value, sender)) ? 'it came from the one the action is for'
              : compares.some((variable) => fact.passes[variable] === 'ai') ? 'the AI read a value it compares'
                : undefined;
      pieces.push({ evidence_id: fact.fact_id, record: { ...fact.variables }, ...(cannot !== undefined ? { cannot } : {}) });
    }
    return { pieces };
  };
