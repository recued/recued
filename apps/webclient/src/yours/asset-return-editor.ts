import type {
  Asset, YoursAssetLoan, YoursAssetReservation, YoursCommandResult, YoursKitReturnReview, YoursReturnReview,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { borrowerLine } from './asset-loan-transfer.js';
import { bookedNames, moveButton } from './asset-move-view.js';
import { confirmedReturn, type AssetRequests } from './asset-requests.js';
import { returnChanges, showCurrentLoan, showReturn } from './asset-return-view.js';
import type { YoursRouteOptions } from './bootstrap-yours-route.js';
import { yoursNode as node } from './yours-view.js';

interface Options {
  form: HTMLFormElement;
  asset: Asset;
  outgoing: YoursAssetLoan;
  outgoing_email?: string;
  reservation?: YoursAssetReservation;
  rpc: Pick<YoursRouteOptions, 'read' | 'change'>;
  requests: AssetRequests;
  active(): boolean;
  close(): void;
  damage(asset: Asset, loan: YoursAssetLoan): void;
  transfer?(asset: Asset, review: YoursReturnReview, booking: YoursAssetReservation): void;
  kit(asset: Asset, loan: YoursAssetLoan, review: YoursKitReturnReview): void;
  write(action: () => Promise<YoursCommandResult | undefined>): Promise<void>;
}

export function mountReturnEditor(options: Options) {
  const { form, asset, outgoing, rpc, active, requests, close } = options;
  form.dataset.yoursReturn = '';
  const heading = form.querySelector('h2')!;
  const top = node(form, 'div', 'return-top');
  top.append(heading);
  const back = moveButton(top, 'Back to Lending', close);
  const body = node(form, 'div', 'pickup-body');
  let plan: YoursReturnReview | undefined;
  let changes: string[] = [];
  let busy = false;
  let reading = 0;

  const focus = (target: HTMLElement) => {
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start' });
  };
  const notice = (title: string, detail: string) => {
    body.replaceChildren();
    const box = node(body, 'div', 'kit-panel pickup-attention');
    box.setAttribute('role', 'status');
    node(box, 'strong', '', title);
    node(box, 'p', '', detail);
    return box;
  };
  function draw(item: Asset, next: YoursReturnReview) {
    body.replaceChildren();
    showReturn(body, next, changes, {
      accept: () => { changes = []; draw(item, next); focus(heading); },
      save: () => { void send(next); },
      damage: () => options.damage(item, next.outgoing),
      transfer: options.transfer && (booking => options.transfer!(item, next, booking)),
    });
  }
  async function load(retry = false, warning = '') {
    if (busy || !active() || requests.read()) return;
    const ticket = ++reading;
    try {
      const snapshot = await rpc.read({ asset_id: asset.id, review_return: true, mark_shown: false });
      if (!active() || ticket !== reading) return;
      const item = snapshot.assets.find(row => row.id === asset.id && row.created_at === asset.created_at);
      const { asset_loans: loans, return_plan: next } = snapshot;
      if (!item || !loans || loans.asset_id !== item.id) {
        focus(notice('Equipment unavailable', 'Go back to Lending and refresh the asset.'));
        return;
      }
      if (loans.current?.id !== outgoing.id) {
        const ended = loans.history.find(row => row.id === outgoing.id);
        const title = ended?.transfer_to ? 'Loan already transferred' : ended?.outcome === 'returned' ? 'Already returned' : 'Loan no longer open';
        const box = notice(title, 'This return made no changes.');
        node(box, 'strong', '', bookedNames([item]));
        const previous = plan ?? options;
        borrowerLine(box, 'Original borrower', previous.outgoing.borrower, previous.outgoing_email);
        showCurrentLoan(box, loans.current, loans.current_borrower_email);
        focus(box);
        return;
      }
      const checked = loans.return_review;
      if (checked?.loan_id === outgoing.id) {
        const loan = loans.current;
        const box = notice('Check the kit contents', 'The loan is still open. Record which parts came back with this item.');
        node(box, 'p', '', bookedNames([checked.contents.kit ?? item]));
        for (const part of checked.contents.parts) node(box, 'p', '', bookedNames([part]));
        moveButton(box, 'Check kit contents', () => options.kit(item, loan, checked), true);
        focus(box);
        return;
      }
      if (!next?.revision || next.asset?.id !== asset.id || next.asset.created_at !== asset.created_at
        || next.outgoing?.id !== outgoing.id || !Array.isArray(next.issues)) {
        focus(notice('Return unavailable', 'Refresh the asset and check that your server supports return review.'));
        return;
      }
      if (!retry && plan?.revision === next.revision && body.querySelector('.transfer-grid')) return;
      if (plan?.revision !== next.revision) {
        changes = returnChanges(plan ?? options, next);
        if (plan && plan.today !== next.today) changes.push('The return day changed. Check the date below.');
        if (plan && !changes.length) changes.push('The equipment or lending restrictions changed.');
      }
      if (warning && !changes.length) changes = [warning];
      plan = next;
      draw(item, next);
      if (changes.length || retry) focus(body);
    } catch (error) {
      if (!active() || ticket !== reading) return;
      const box = notice('Couldn’t review the return', classifyRpcError(error).copy);
      moveButton(box, 'Try again', () => { void load(true); }, true);
      focus(box);
    }
  }
  async function send(review: YoursReturnReview, pending?: string) {
    if (busy || !active() || plan !== review || changes.length || requests.read() !== pending) return;
    busy = true;
    reading++;
    const request_id = pending ?? 'return:' + globalThis.crypto.randomUUID();
    let warning = '';
    await options.write(async () => {
      try {
        if (pending) return await requests.check(rpc.change, pending);
        requests.remember(request_id);
        const result = await rpc.change({ action: 'asset.return.save', id: asset.id, asset_created_at: asset.created_at,
          loan_id: outgoing.id, review_revision: review.revision, request_id });
        const receipt = result.return_resolution;
        if (!confirmedReturn(result, request_id, asset) || receipt?.state !== 'saved' || receipt.loan_id !== outgoing.id)
          throw new Error('Return unconfirmed.');
        return result;
      } catch (error) {
        const failure = classifyRpcError(error);
        if (!pending && failure.code === 'resource_changed') {
          requests.forget(request_id);
          warning = failure.copy;
        }
        return undefined;
      }
    });
    busy = false;
    if (!active()) return;
    if (warning) {
      notice('Checking the loan again…', warning);
      await load(true, warning);
      return;
    }
    heading.textContent = 'Check return';
    back.textContent = 'Leave and check later';
    const box = notice(pending ? 'Still waiting for confirmation' : 'Was the return recorded?',
      'Checking confirms the saved return or stops this request if it hasn’t arrived yet.');
    node(box, 'p', 'yours-muted', bookedNames([review.asset]));
    node(box, 'p', '', [review.outgoing.borrower.name, review.outgoing_email ?? review.outgoing.borrower.contact_id].filter(Boolean).join(' · '));
    moveButton(box, 'Check return', () => { void send(review, request_id); }, true);
    focus(box);
  }
  node(body, 'p', 'yours-muted', 'Checking the equipment and loan…').setAttribute('role', 'status');
  void load();
  return { refresh: () => load(), dispose: () => { reading++; } };
}
