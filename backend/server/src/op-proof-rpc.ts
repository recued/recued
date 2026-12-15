/** D-410 slice 9, part 2 — the test that proves an op's declaration, and the proofs the pack's page shows (§3.4, 10;
 *  §3.6; ruling 11).
 *
 *  `collection.operation.proveTerms`: the owner names one record and says what they see for it at the vendor (whom it
 *  pays, what is still due, in what); Recued reads the record through the pack's own Settles read on the connection
 *  the owner names, as the gate reads it for a check, and tries every wrong call against it with the gate's own
 *  comparisons (`proveOpTerms`). The outcome is kept, proven or not, and replaces the op's earlier test. Reading moves
 *  no money, so the record may be at the vendor's sandbox or in the owner's own account.
 *
 *  `collection.operation.listProofs`: each tested op of an ingredient, for its pack's page. Paired owner only, and
 *  reserved out of the MCP catalog with the rest of `collection.operation.*`. */
import {
  RpcError, operationTermsOf, opLiftTermsHash, payoutTermsOf, proveOpTerms,
  type HandlerSlice, type IngredientManifest, type OpTermDeclaration, type OpTermProofResult, type ServerRpcRegistry,
  type StatedRecord, type StoredOpProof,
} from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';
import type { OpProofStore } from './storage/op-proof-store.js';
import type { WsClient } from './ws-server.js';

type Methods = 'collection.operation.proveTerms' | 'collection.operation.listProofs';

export interface OpProofRpcDeps {
  readonly proofs?: OpProofStore;
  readonly getManifest: (slug: string) => IngredientManifest | null | undefined;
  /** Read one record through the pack's own read, on a connection, as the gate reads it for a check: the vendor's
   *  answer, or undefined when it has no such record. Throws what the read threw. */
  readonly readRecord?: (input: {
    readonly ingredient_id: string; readonly operation_key: string; readonly connection: string;
    readonly args: Readonly<Record<string, unknown>>;
    /** The owner's own call, from their paired webclient. */
    readonly source: Readonly<Record<string, unknown>>;
  }) => Promise<unknown>;
  readonly auditLog?: Pick<AuditLogStore, 'logActivity'>;
  readonly now?: () => number;
}

const text = (method: string, field: string, value: unknown, max = 200): string => {
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) {
    throw new RpcError('bad_request', `${method}: ${field} must be a non-empty string of at most ${max} characters`);
  }
  return value.trim();
};

const statedRecord = (method: string, value: unknown): StatedRecord => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new RpcError('bad_request', `${method}: record must be { id, payee, due, currency }`);
  }
  const record = value as Record<string, unknown>;
  const due = text(method, 'record.due', record.due, 32);
  if (!/^\d+(\.\d+)?$/.test(due)) throw new RpcError('bad_request', `${method}: record.due must be an amount, like 125.00`);
  const currency = text(method, 'record.currency', record.currency, 3);
  if (!/^[A-Za-z]{3}$/.test(currency)) throw new RpcError('bad_request', `${method}: record.currency must be a currency code`);
  return { id: text(method, 'record.id', record.id), payee: text(method, 'record.payee', record.payee), due,
    currency: currency.toUpperCase() };
};

/** The read's own arguments for one record, by the author's map (read argument → call argument): only the record's id
 *  is known before the call, so a read that needs any other argument cannot be made for the test. */
const readArgsFor = (declaration: OpTermDeclaration, id: string): Record<string, unknown> | undefined => {
  const read = declaration.settles?.read;
  const from = declaration.settles?.from;
  if (read === undefined || from === undefined || !('arg' in from)) return undefined;
  const args: Record<string, unknown> = {};
  for (const [readArg, callArg] of Object.entries(read.args)) {
    if (callArg !== from.arg) return undefined;
    args[readArg] = id;
  }
  return args;
};

export const makeOpProofRpcHandlers = (
  deps: OpProofRpcDeps | undefined,
): HandlerSlice<ServerRpcRegistry, Methods, WsClient> | undefined => {
  if (deps === undefined) return undefined;
  const now = deps.now ?? Date.now;
  const configured = (method: string): OpProofRpcDeps & Required<Pick<OpProofRpcDeps, 'proofs'>> => {
    if (deps.proofs === undefined) throw new RpcError('not_configured', `${method}: proofs are not wired`, 501);
    return deps as OpProofRpcDeps & Required<Pick<OpProofRpcDeps, 'proofs'>>;
  };
  // The owner's alone: a paired webclient, never the Bridge (and `collection.operation.` is reserved out of MCP).
  const owner = (method: string, client: WsClient): void => {
    if (!client.instance_id || client.client_kind !== 'webclient') {
      throw new RpcError('unauthorized', `${method}: an op's proof is tested from a paired webclient.`, 401);
    }
  };
  return {
    methods: ['collection.operation.proveTerms', 'collection.operation.listProofs'],
    handlers: {
      'collection.operation.proveTerms': async (args, client): Promise<{ proof: StoredOpProof }> => {
        const method = 'collection.operation.proveTerms';
        owner(method, client);
        const d = configured(method);
        if (d.readRecord === undefined) throw new RpcError('not_configured', `${method}: reading a record is not wired`, 501);
        const a = (args ?? {}) as Record<string, unknown>;
        const ingredient_id = text(method, 'ingredient_id', a.ingredient_id);
        const operation_id = text(method, 'operation_id', a.operation_id);
        const connection = text(method, 'connection', a.connection);
        const stated = statedRecord(method, a.record);
        const manifest = d.getManifest(ingredient_id);
        if (manifest === null || manifest === undefined) {
          throw new RpcError('not_found', `${method}: '${ingredient_id}' is not loaded`, 404, method);
        }
        const operationKey = Object.keys(manifest.operations ?? {})
          .find((key) => manifest.operations?.[key]?.operation_id === operation_id);
        if (operationKey === undefined) {
          throw new RpcError('not_found', `${method}: '${ingredient_id}' declares no operation '${operation_id}'`, 404, method);
        }
        const terms = operationTermsOf(manifest, operationKey);
        const pays = payoutTermsOf(terms);
        if (!pays.some((declaration) => declaration.settles?.read !== undefined)) {
          throw new RpcError('bad_request', `${method}: it reads no record before it acts, so there is nothing to prove`, 400, method);
        }
        // Each record read once; what could not be read is why its term was not tried.
        const records = new Map<OpTermDeclaration, unknown>();
        const unread = new Map<OpTermDeclaration, string>();
        for (const declaration of pays) {
          const readArgs = readArgsFor(declaration, stated.id);
          const read = declaration.settles?.read;
          if (read === undefined) continue;
          if (readArgs === undefined) { unread.set(declaration, 'its read needs more than the record\'s id'); continue; }
          try {
            const record = await d.readRecord!({ ingredient_id, operation_key: read.op, connection, args: readArgs,
            source: { channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: client.instance_id ?? 'webclient' } });
            if (record === undefined || record === null) {
              unread.set(declaration, `there is no ${declaration.settles!.record} ${stated.id} at the vendor`);
            } else records.set(declaration, record);
          } catch (error) {
            unread.set(declaration, `the ${declaration.settles!.record} could not be read: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        const tried = proveOpTerms(terms, (declaration) => records.get(declaration), stated);
        const results: OpTermProofResult[] = tried.results.map((result, index) => {
          const why = unread.get(pays[index]!);
          return why === undefined ? result : { term: result.term, cannot: why };
        });
        const proof = d.proofs.keep({
          ingredient_id, operation_id, terms_hash: opLiftTermsHash(terms),
          proven: tried.proven && unread.size === 0, at: now(), connection, record_id: stated.id, results,
        });
        if (d.auditLog !== undefined) {
          void d.auditLog.logActivity({
            activity_id: '', timestamp: proof.at, action: 'op_proof_tested', target: operation_id,
            detail: JSON.stringify({ ingredient_id, operation_id, proven: proof.proven, connection, record_id: stated.id }),
          }).catch(() => undefined);
        }
        return { proof };
      },
      'collection.operation.listProofs': async (args, client): Promise<{ proofs: StoredOpProof[] }> => {
        const method = 'collection.operation.listProofs';
        owner(method, client);
        const d = configured(method);
        const ingredient_id = text(method, 'ingredient_id', ((args ?? {}) as Record<string, unknown>).ingredient_id);
        return { proofs: d.proofs.forIngredient(ingredient_id) };
      },
    },
  };
};
