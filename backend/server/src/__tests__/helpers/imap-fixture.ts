/** Loopback IMAP fixture for inbound drives through stock ImapFlow.
 * DEV/TEST ONLY: never imported by production composition.
 *
 * Deliberately supports an INBOX, a Sent folder flagged `\Sent` (D-315 reads
 * owner requests from the account's own sent copy) and a Drafts folder flagged
 * `\Drafts` that a client APPENDs to (D-408: a draft copied into the mailbox),
 * initial SINCE scans,
 * full-source reads and append notifications, and what another mail client does
 * to a folder: change a message's flags, or delete it. Unsupported commands fail
 * rather than pretend success.
 * No TLS, persistence, client-side STORE/EXPUNGE or mail submission. Credentials
 * are fixture data. IDLE/DONE/EXISTS follow https://www.rfc-editor.org/rfc/rfc2177.html.
 */
import { createServer, type Socket } from 'node:net';

interface Message { uid: number; raw: Buffer; date: Date; flags: string[] }
interface Session { socket: Socket; selected: string | null; idleTag: string | null; announced: number }
export interface ImapFixtureEvent {
  command: string;
  range?: string;
  uids?: number[];
  count?: number;
}
export type ImapFixtureMailbox = 'INBOX' | 'Sent' | 'Drafts';
export interface ImapFixture {
  port: number;
  /** Returns the message's UID. `flags` defaults to `\Seen`. */
  append(raw: string, date?: Date, mailbox?: ImapFixtureMailbox, flags?: string[]): number;
  /** Another client changes a message's flags; an IDLE session hears of it. */
  setFlags(uid: number, flags: string[], mailbox?: ImapFixtureMailbox): void;
  /** Another client deletes a message (EXPUNGE); an IDLE session hears of it.
   *  Its UID is never used again. */
  remove(uid: number, mailbox?: ImapFixtureMailbox): void;
  /** Drops every open connection, as a network outage would; the server stays
   *  up for the clients to connect again. */
  dropConnections(): void;
  /** Resets every open connection (a TCP RST), as a router or firewall that
   *  lost track of it would: the client reads a socket error, not a close. */
  resetConnections(): void;
  /** Resets the next connection to send `command` (`EXAMINE`, `UID SEARCH`)
   *  instead of answering it, as a network failure mid-command would. */
  resetOnNext(command: string): void;
  /** Declines the next `count` sign-ins (default 1) as a server that cannot serve one now does. A `reply` answers
   *  the AUTHENTICATE in place of the credential check (`NO [UNAVAILABLE] Temporary System Error`). `'bye'` ends the
   *  session before its sign-in, as a server going down does: the greeting names no capabilities, so the client asks,
   *  and the answer carries an untagged BYE. The socket stays open until the client closes it, so the client always
   *  reads the BYE before any close. */
  declineSignIns(reply: string, count?: number): void;
  /** `messages` counts the INBOX, as it did before the Sent folder existed. */
  status(): { messages: number; sent: number; drafts: number; idle: number; events: ImapFixtureEvent[]; unsupported: string[] };
  /** What a folder holds, oldest first: each message's source, as the client stored it, and its flags. */
  contents(mailbox: ImapFixtureMailbox): Array<{ uid: number; raw: string; flags: string[] }>;
  close(): Promise<void>;
}

const capabilities = 'IMAP4rev1 IDLE AUTH=PLAIN SASL-IR UIDPLUS';
const uidValidity = (box: ImapFixtureMailbox): number => (box === 'INBOX' ? 1 : box === 'Sent' ? 2 : 3);
const imapDate = (date: Date): string => {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getUTCDate())}-${months[date.getUTCMonth()]}-${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} +0000`;
};
const inRange = (value: number, range: string, maximum: number): boolean => range.split(',').some(part => {
  const values = part.split(':').map(item => item === '*' ? maximum : Number(item));
  const first = values[0] ?? 0;
  const last = values[1] ?? first;
  return value >= Math.min(first, last) && value <= Math.max(first, last);
});

/** Closed subset used by the production initial scan, Sent reconciliation and
 * the catch-up after a reconnect (`UID <set>`, `*` being the mailbox's highest
 * UID). Unknown keys fail instead of making a provider check silently pass. */
const searchFilter = (args: string, highestUid: number): ((message: Message) => boolean) | undefined => {
  const tokens = args.match(/"(?:\\.|[^"\\])*"|[^\s"]+/gu) ?? [];
  const values = tokens.map(token => token.startsWith('"') ? token.slice(1, -1).replace(/\\(["\\])/gu, '$1') : token);
  const filters: Array<(message: Message) => boolean> = [];
  for (let i = 0; i < values.length; i++) {
    const key = values[i]!.toUpperCase();
    if (key === 'ALL') continue;
    if (key === 'UID') {
      const set = values[++i];
      if (!set || !/^[0-9*:,]+$/u.test(set)) return undefined;
      filters.push(message => inRange(message.uid, set, highestUid));
    } else if (key === 'SINCE' || key === 'BEFORE') {
      const value = values[++i];
      if (!value || !/^\d{1,2}-[A-Za-z]{3}-\d{4}$/u.test(value)) return undefined;
      const cutoff = Date.parse(`${value} 00:00:00 GMT`);
      if (!Number.isFinite(cutoff)) return undefined;
      filters.push(message => key === 'SINCE' ? message.date.getTime() >= cutoff : message.date.getTime() < cutoff);
    } else if (key === 'HEADER') {
      const name = values[++i]?.toLowerCase(), needle = values[++i]?.toLowerCase();
      if (!name || needle === undefined || !/^[a-z0-9-]+$/u.test(name)) return undefined;
      filters.push(message => {
        const headers = message.raw.toString('utf8').split('\r\n\r\n', 1)[0]!.replace(/\r\n[ \t]+/gu, ' ');
        return headers.split('\r\n').some(line => {
          const colon = line.indexOf(':');
          return line.slice(0, colon).toLowerCase() === name && line.slice(colon + 1).trim().toLowerCase().includes(needle);
        });
      });
    } else return undefined;
  }
  return values.length ? message => filters.every(filter => filter(message)) : undefined;
};

export async function startImapFixture(options: { username?: string; password?: string } = {}): Promise<ImapFixture> {
  const username = options.username ?? 'bench';
  const password = options.password ?? 'bench-imap-password';
  const boxes: Record<ImapFixtureMailbox, Message[]> = { INBOX: [], Sent: [], Drafts: [] };
  // How many messages each folder was ever given, so a deleted one's UID is
  // never handed out again (UIDs only go up).
  const appended: Record<ImapFixtureMailbox, number> = { INBOX: 0, Sent: 0, Drafts: 0 };
  const nextUid = (box: ImapFixtureMailbox): number => 101 + appended[box] * 7;
  const messageOf = (box: ImapFixtureMailbox, uid: number): { message: Message; seq: number } => {
    const index = boxes[box].findIndex(message => message.uid === uid);
    if (index < 0) throw new Error(`no message ${uid} in ${box}`);
    return { message: boxes[box][index]!, seq: index + 1 };
  };
  const idleOn = (box: ImapFixtureMailbox): Session[] => [...sessions].filter(session => session.idleTag && session.selected === box);
  const boxOf = (name: string): ImapFixtureMailbox | undefined => (Object.keys(boxes) as ImapFixtureMailbox[]).find(box => box.toLowerCase() === name.toLowerCase());
  const sessions = new Set<Session>();
  const events: ImapFixtureEvent[] = [];
  const unsupported: string[] = [];
  let resetOn: string | null = null;
  // The sign-ins still to decline (`declineSignIns`): a `'bye'` is taken by a session as it opens, a reply by an
  // AUTHENTICATE.
  let declines: { reply: string; left: number } | null = null;
  const takeDecline = (bye: boolean): string | null => {
    if (declines === null || declines.left <= 0 || (declines.reply === 'bye') !== bye) return null;
    declines.left -= 1;
    return declines.reply;
  };
  const say = (session: Session, line: string): void => { if (!session.socket.destroyed) session.socket.write(`${line}\r\n`); };
  const announce = (session: Session): void => {
    const messages = session.selected ? boxes[session.selected as ImapFixtureMailbox] : undefined;
    if (!messages || !session.idleTag || session.announced === messages.length) return;
    session.announced = messages.length;
    events.push({ command: 'EXISTS', count: messages.length });
    say(session, `* ${messages.length} EXISTS`);
  };
  const server = createServer(socket => {
    const session: Session = { socket, selected: null, idleTag: null, announced: 0 };
    sessions.add(session);
    socket.on('close', () => sessions.delete(session));
    socket.on('error', () => {});
    let buffered = Buffer.alloc(0);
    // An APPEND waiting for its message: the literal's octets follow the command line.
    let literal: { tag: string; box: ImapFixtureMailbox; flags: string[]; size: number } | null = null;
    let authenticated = false;
    let authTag: string | null = null;
    // A session the server ends before its sign-in (`declineSignIns('bye')`).
    const goingDown = takeDecline(true) !== null;
    const authenticate = (tag: string, token: string): void => {
      const declined = takeDecline(false);
      if (declined !== null) { say(session, `${tag} ${declined}`); return; }
      const parts = Buffer.from(token, 'base64').toString('utf8').split('\0');
      authenticated = parts.length === 3 && parts[1] === username && parts[2] === password;
      say(session, `${tag} ${authenticated ? 'OK authenticated' : 'NO [AUTHENTICATIONFAILED] invalid fixture credentials'}`);
    };
    say(session, goingDown ? '* OK Recued inbound fixture' : `* OK [CAPABILITY ${capabilities}] Recued inbound fixture`);
    socket.on('data', (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      for (;;) {
        if (literal) {
          // The message, then the CRLF that ends the APPEND command.
          if (buffered.length < literal.size + 2) break;
          const raw = buffered.subarray(0, literal.size);
          if (buffered.subarray(literal.size, literal.size + 2).toString('latin1') !== '\r\n') { socket.destroy(); break; }
          buffered = buffered.subarray(literal.size + 2);
          const { tag, box, flags } = literal;
          literal = null;
          const uid = nextUid(box);
          appended[box] += 1;
          boxes[box].push({ uid, raw: Buffer.from(raw), date: new Date(), flags });
          for (const other of sessions) announce(other);
          say(session, `${tag} OK [APPENDUID ${uidValidity(box)} ${uid}] APPEND completed`);
          continue;
        }
        const end = buffered.indexOf('\r\n');
        if (end < 0) break;
        const line = buffered.subarray(0, end).toString('utf8');
        buffered = buffered.subarray(end + 2);
        if (authTag) { const tag = authTag; authTag = null; authenticate(tag, line); continue; }
        if (session.idleTag) {
          if (line.toUpperCase() !== 'DONE') { socket.destroy(); break; }
          events.push({ command: 'DONE' });
          say(session, `${session.idleTag} OK IDLE completed`);
          session.idleTag = null;
          continue;
        }
        const parsed = /^(\S+) (UID )?([A-Za-z]+)(?: (.*))?$/u.exec(line);
        if (!parsed) { socket.destroy(); break; }
        const tag = parsed[1]!;
        const uidMode = Boolean(parsed[2]);
        const verb = parsed[3]!.toUpperCase();
        const args = parsed[4] ?? '';
        const command = `${uidMode ? 'UID ' : ''}${verb}`;
        events.push({ command }); // Never record authentication arguments.
        if (resetOn === command) {
          resetOn = null;
          sessions.delete(session);
          socket.resetAndDestroy();
          break;
        }
        const ok = (): void => say(session, `${tag} OK ${verb} completed`);
        const bad = (): void => { unsupported.push(command); say(session, `${tag} BAD unsupported fixture command`); };
        if (verb === 'CAPABILITY') {
          if (goingDown) say(session, '* BYE Recued inbound fixture is going down');
          say(session, `* CAPABILITY ${capabilities}`); ok(); continue;
        }
        if (verb === 'LOGOUT') { say(session, '* BYE closing'); ok(); socket.end(); continue; }
        if (verb === 'AUTHENTICATE' && /^PLAIN(?: |$)/u.test(args)) {
          const token = args.slice(6).trim();
          if (token) authenticate(tag, token); else { authTag = tag; say(session, '+'); }
          continue;
        }
        if (!authenticated) { say(session, `${tag} NO authenticate first`); continue; }
        if (verb === 'LIST' || verb === 'LSUB') {
          if (args === '"" ""') { say(session, `* ${verb} (\\Noselect) "/" ""`); ok(); continue; }
          const pattern = /^(?:"" )?"?([^"]*)"?$/u.exec(args)?.[1] ?? '';
          const names = pattern === '*' || pattern === '%' ? Object.keys(boxes) as ImapFixtureMailbox[] : [boxOf(pattern)].filter((box): box is ImapFixtureMailbox => !!box);
          if (!names.length) { bad(); continue; }
          for (const name of names) say(session, `* ${verb} (${name === 'Sent' ? '\\Sent' : name === 'Drafts' ? '\\Drafts' : ''}) "/" "${name}"`);
          ok(); continue;
        }
        if (verb === 'SELECT' || verb === 'EXAMINE') {
          const box = boxOf(/^"?([^"]+)"?$/u.exec(args)?.[1] ?? '');
          if (!box) { say(session, `${tag} NO no such mailbox`); continue; }
          const messages = boxes[box];
          session.selected = box; session.announced = messages.length;
          say(session, '* FLAGS (\\Seen)');
          say(session, `* ${messages.length} EXISTS`);
          say(session, '* 0 RECENT');
          say(session, `* OK [UIDVALIDITY ${uidValidity(box)}] stable fixture UIDs`);
          say(session, `* OK [UIDNEXT ${nextUid(box)}] next UID`);
          say(session, `${tag} OK [READ-ONLY] ${verb} completed`);
          continue;
        }
        if (verb === 'NOOP') { ok(); continue; }
        // D-408 — a client stores a message in a folder: `APPEND <box> [(flags)] ["date"] {octets}`, then the
        // octets after a continuation. No mailbox needs to be selected (RFC 3501 §6.3.11).
        if (verb === 'APPEND') {
          const append = /^"?([^" ]+)"? (?:\(([^)]*)\) )?(?:"[^"]*" )?\{(\d+)\}$/u.exec(args);
          const box = append ? boxOf(append[1]!) : undefined;
          if (!append || !box) { bad(); continue; }
          literal = { tag, box, flags: (append[2] ?? '').split(' ').filter(Boolean), size: Number(append[3]) };
          say(session, '+ Ready for literal data');
          continue;
        }
        if (!session.selected) { say(session, `${tag} NO select a mailbox first`); continue; }
        const messages = boxes[session.selected as ImapFixtureMailbox];
        if (verb === 'IDLE') {
          session.idleTag = tag; say(session, '+ idling'); announce(session); continue;
        }
        if (verb === 'SEARCH') {
          const matches = searchFilter(args, Math.max(0, ...messages.map(message => message.uid)));
          if (!matches) { bad(); continue; }
          const found = messages.flatMap((message, index) => matches(message) ? [uidMode ? message.uid : index + 1] : []);
          say(session, `* SEARCH${found.length ? ` ${found.join(' ')}` : ''}`); ok(); continue;
        }
        if (verb === 'FETCH') {
          // One data item goes unparenthesized (RFC 3501 §6.4.5), as ImapFlow
          // sends it: `UID FETCH 101 UID`.
          const fetch = /^([0-9*:,]+) (?:\((.+)\)|([A-Za-z0-9.[\]]+))$/u.exec(args);
          if (!fetch) { bad(); continue; }
          const range = fetch[1]!;
          const query = fetch[2] ?? fetch[3]!;
          const maximum = uidMode ? messages.at(-1)?.uid ?? 0 : messages.length;
          const selected = messages.flatMap((message, index) => inRange(uidMode ? message.uid : index + 1, range, maximum) ? [{ message, seq: index + 1 }] : []);
          events.push({ command: `${command} result`, range, uids: selected.map(({ message }) => message.uid) });
          for (const { message, seq } of selected) {
            const fields = [`UID ${message.uid}`];
            if (/\bRFC822\.SIZE\b/u.test(query)) fields.push(`RFC822.SIZE ${message.raw.length}`);
            if (/\bFLAGS\b/u.test(query)) fields.push(`FLAGS (${message.flags.join(' ')})`);
            if (/\bINTERNALDATE\b/u.test(query)) fields.push(`INTERNALDATE "${imapDate(message.date)}"`);
            // The production canonicalizer reads RFC-822 source, not ENVELOPE.
            if (/\bENVELOPE\b/u.test(query)) fields.push('ENVELOPE (NIL NIL NIL NIL NIL NIL NIL NIL NIL NIL)');
            if (/BODY(?:\.PEEK)?\[\]/u.test(query)) {
              say(session, `* ${seq} FETCH (${fields.join(' ')} BODY[] {${message.raw.length}}`);
              socket.write(message.raw); say(session, ')');
            } else say(session, `* ${seq} FETCH (${fields.join(' ')})`);
          }
          ok(); continue;
        }
        bad();
      }
    });
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('IMAP fixture has no TCP address');
  return {
    port: address.port,
    append(raw, date = new Date(), mailbox = 'INBOX', flags = ['\\Seen']) {
      if (!Number.isFinite(date.getTime())) throw new Error('Invalid message date');
      const messages = boxes[mailbox];
      // UIDs intentionally differ from sequence numbers to expose wrong fetches.
      const uid = nextUid(mailbox);
      appended[mailbox] += 1;
      messages.push({ uid, raw: Buffer.from(raw), date: new Date(date), flags: [...flags] });
      for (const session of sessions) announce(session);
      return uid;
    },
    setFlags(uid, flags, mailbox = 'INBOX') {
      const { message, seq } = messageOf(mailbox, uid);
      message.flags = [...flags];
      for (const session of idleOn(mailbox)) {
        events.push({ command: 'FETCH FLAGS', uids: [uid] });
        say(session, `* ${seq} FETCH (UID ${uid} FLAGS (${message.flags.join(' ')}))`);
      }
    },
    dropConnections() {
      for (const session of [...sessions]) {
        sessions.delete(session);
        session.socket.destroy();
      }
    },
    resetConnections() {
      for (const session of [...sessions]) {
        sessions.delete(session);
        session.socket.resetAndDestroy();
      }
    },
    resetOnNext(command) { resetOn = command; },
    declineSignIns(reply, count = 1) { declines = { reply, left: count }; },
    remove(uid, mailbox = 'INBOX') {
      const { seq } = messageOf(mailbox, uid);
      boxes[mailbox].splice(seq - 1, 1);
      for (const session of idleOn(mailbox)) {
        events.push({ command: 'EXPUNGE', uids: [uid] });
        say(session, `* ${seq} EXPUNGE`);
        session.announced = boxes[mailbox].length;
      }
    },
    contents: mailbox => boxes[mailbox].map(message => ({ uid: message.uid, raw: message.raw.toString('utf8'), flags: [...message.flags] })),
    status: () => ({ messages: boxes.INBOX.length, sent: boxes.Sent.length, drafts: boxes.Drafts.length,
      idle: [...sessions].filter(session => session.idleTag).length,
      events: events.map(event => ({ ...event })), unsupported: [...unsupported] }),
    async close() {
      for (const session of sessions) session.socket.destroy();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  };
}
