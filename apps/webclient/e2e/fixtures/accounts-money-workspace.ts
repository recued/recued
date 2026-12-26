import type { CustomerAccount, CustomerAccountContactDefaultsRecord, CustomerAccountPaymentRecord, CustomerAccountPaymentReceipt, CustomerAccountStatement, CustomerPaymentHistory, CustomerInvoiceCreditRecord, CustomerInvoiceCreditCopy, CustomerRefundAction, CustomerRefundDocument, CustomerReceivablesAging, CustomerPaymentCorrectionRecord, CustomerAccountPaymentCorrectionRecord, CustomerCreditCorrectionRecord, CustomerRefundCorrectionRecord } from '@recued/contracts';
import type { CustomerAccountPaymentCorrectionPrepareInput, CustomerAccountPaymentCorrectionPreview } from '@recued/contracts';

/** Add representative financial projections to the full-app customer fixture.
 * Install both functions in the same init script; all UI and routing stay real. */
export const installAccountsMoneyWorkspaceFixture = () => {
  type Reply = { result?: unknown;error?: { code: string;message: string } };
  const view = window as Window & { __receptionFixture?: (method: string,args: unknown) => Promise<Reply | undefined>;__financeWorkspace?: { calls: Array<{method: string;args: Record<string, unknown>}>;hold?: string;release?: () => void;fail?: string };__app?: { fireMessage(message: unknown): void } };
  const original = view.__receptionFixture!;const fixture = view.__financeWorkspace = {calls: []} as NonNullable<typeof view.__financeWorkspace>;
  const params = new URLSearchParams(location.search);fixture.hold=params.get('finance_hold')??undefined;const now = Date.now();const hash = 'a'.repeat(64);const plan = 'b'.repeat(64);
  const contacts = new Map<string,CustomerAccountContactDefaultsRecord>();let accounts: CustomerAccount[] | undefined;
  const clone = <T>(value: T): T => structuredClone(value);
  const units = (v: string) => { const [w,f=''] = v.split('.');return BigInt(w!)*10000n+BigInt(f.padEnd(4,'0')); };
  const decimal = (v: bigint) => `${v/10000n}.${String(v%10000n).padStart(4,'0')}`;
  const baseStatement = async (id: string) => (await original('reception.accounts.statement',{account_id: id}))!.result as CustomerAccountStatement;
  const accountPayment = (id: string): CustomerAccountPaymentRecord => ({ account_payment_id: 'account-payment-1',account_id: id,customer: 'Morgan Studio',business_name: 'Studio',currency: 'GBP',amount: '10.0000',received_on: '2026-10-10',method: 'bank transfer',reference: 'ACCOUNT-1',prepared_at: now-86400000,prepared_by: 'owner',applied_at: now-80000000,
    allocations: [{job_id:'job-1',signoff_id:'offer-1',invoice_id:'invoice-1',invoice_ref:'INV-1',payment_id:'P1',amount:'10.0000',before_paid:'10.1234',after_paid:'20.1234',before_outstanding:'109.8766',after_outstanding:'99.8766'}] });
  const accountReceipt = (id: string): CustomerAccountPaymentReceipt => ({ format:'recued.customer-account-payment-receipt',version:1,statement_hash:hash,captured_at:now,payment:accountPayment(id),current_allocated:'20.1234',allocations:accountPayment(id).allocations.map(a=>({...a,state:'changed',current_payment:{payment_id:'P1',amount:'20.1234',received_on:'2026-10-11',method:'bank transfer',reference:'PAY-1'},current_paid:'20.1234',current_outstanding:'99.8766'})) });
  const credit = (id: string): CustomerInvoiceCreditRecord => ({ credit_id:'credit-1',credit_ref:'CR-1',signoff_id:id,invoice_id:'invoice-1',invoice_ref:'INV-1',currency:'GBP',amount:'10.0000',issued_on:'2026-10-12',reason:'Reduced drawing scope.',before_balance:{amount_paid:'20.1234',amount_credited:'0.0000',outstanding:'99.8766',status:'open'},after_balance:{amount_paid:'20.1234',amount_credited:'10.0000',outstanding:'89.8766',status:'open'},prepared_at:now-86400000,prepared_by:'owner',applied_at:now-80000000 });
  const liability = {amount_refund_credited:'5.0000',amount_refunded:'2.0000',refund_due:'3.0000',net_received:'18.1234',net_invoice_total:'105.0000'};
  const refund = (id: string): CustomerRefundAction => ({action_id:'refund-action-1',signoff_id:id,invoice_id:'invoice-1',invoice_ref:'INV-1',currency:'GBP',kind:'refund',invoice_total:'120.0000',amount_paid:'20.1234',amount_credited:'10.0000',outstanding:'89.8766',
    credit:{credit_id:'paid-credit-1',credit_ref:'PC-1',payment_id:'P1',amount:'5.0000',issued_on:'2026-10-12',reason:'Partial delivery adjustment.'},refund:{refund_id:'refund-1',refund_ref:'RF-1',credit_id:'paid-credit-1',payment_id:'P1',amount:'2.0000',returned_on:'2026-10-13',reason:'Recorded return to the customer.',method:'bank transfer',reference:'RETURN-1'},payment:{payment_id:'P1',amount:'20.1234',received_on:'2026-10-11',method:'bank transfer',reference:'PAY-1'},before:{...liability,amount_refunded:'0.0000',refund_due:'5.0000',net_received:'20.1234'},after:liability,prepared_at:now-86400000,prepared_by:'owner',applied_at:now-80000000 });
  const paymentCorrection = (id: string): CustomerPaymentCorrectionRecord => ({correction_id:'payment-correction-1',signoff_id:id,payment_id:'P1',invoice_id:'invoice-1',invoice_ref:'INV-1',currency:'GBP',action:'void',reason:'Duplicate recorded payment.',before:refund(id).payment,after:null,before_balance:{amount_paid:'20.1234',outstanding:'99.8766',status:'open'},after_balance:{amount_paid:'0.0000',outstanding:'120.0000',status:'open'},prepared_at:now,prepared_by:'owner',applied_at:null});
  const accountCorrection = (): CustomerAccountPaymentCorrectionRecord => ({correction_id:'account-correction-1',account_payment_id:'account-payment-1',account_id:'account-0',customer:'Morgan Studio',currency:'GBP',action:'void',reason:'Duplicate recorded payment.',before_amount:'20.1234',after_amount:'0.0000',allocations:[paymentCorrection('offer-1')],prepared_at:now,prepared_by:'owner',applied_at:null});
  const comparisonReceipt = (): CustomerAccountPaymentReceipt => {
    const payment = accountPayment('account-0');
    payment.amount = '160.0000';
    payment.allocations = Array.from({ length: 8 }, (_, i) => ({
      job_id: 'job-1', signoff_id: `offer-${i + 1}`, invoice_id: `invoice-${i + 1}`,
      invoice_ref: `INV-${i + 1}`, payment_id: `P${i + 1}`, amount: '20.0000',
      before_paid: '0.0000', after_paid: '20.0000', before_outstanding: '120.0000', after_outstanding: '100.0000',
    }));
    return {
      ...accountReceipt(payment.account_id),
      payment, current_allocated: payment.amount,
      allocations: payment.allocations.map(allocation => ({
        ...allocation, state: 'unchanged',
        current_payment: { payment_id: allocation.payment_id, amount: allocation.amount, received_on: payment.received_on,
          method: payment.method, reference: payment.reference },
        current_paid: allocation.amount, current_outstanding: allocation.after_outstanding,
      })),
    };
  };
  const comparisonPreview = (input: CustomerAccountPaymentCorrectionPrepareInput): CustomerAccountPaymentCorrectionPreview => {
    const receipt = comparisonReceipt();
    const correction: CustomerAccountPaymentCorrectionRecord = {
      ...accountCorrection(), action: input.action, reason: input.reason, before_amount: receipt.current_allocated,
      after_amount: input.amount ?? '0.0000',
      allocations: receipt.allocations.map(allocation => {
        const replacement = input.allocations?.find(entry => entry.payment_id === allocation.payment_id)?.amount ?? '0';
        const amount = decimal(units(replacement));
        const before = allocation.current_payment!;
        const after = units(amount) === 0n ? null : {
          payment_id: allocation.payment_id, amount, received_on: input.received_on!, method: input.method, reference: input.reference,
        };
        return {
          ...paymentCorrection(allocation.signoff_id),
          correction_id: `correction-${allocation.payment_id}`, payment_id: allocation.payment_id, invoice_id: allocation.invoice_id,
          invoice_ref: allocation.invoice_ref, action: after ? 'correct' : 'void', before, after,
          before_balance: { amount_paid: before.amount, outstanding: allocation.current_outstanding, status: 'open' },
          after_balance: { amount_paid: amount, outstanding: decimal(units('120') - units(amount)), status: 'open' },
        };
      }),
    };
    const summaries = correction.allocations.map(entry => (
      `${entry.invoice_ref}: ${entry.before.amount} → ${entry.after?.amount ?? 'removed'} GBP. Outstanding ${entry.before_balance.outstanding} → ${entry.after_balance.outstanding} GBP.`
    ));
    return { correction, review: { correction_id: correction.correction_id, expected_plan_hash: plan, summary: summaries.join('\n') } };
  };
  const creditCorrection = (id: string): CustomerCreditCorrectionRecord => ({correction_id:'credit-correction-1',signoff_id:id,invoice_id:'invoice-1',invoice_ref:'INV-1',currency:'GBP',action:'reverse',reason:'Duplicate credit entry.',reversed_on:'2026-11-22',before:credit(id),replacement:null,before_balance:credit(id).after_balance,after_balance:credit(id).before_balance,prepared_at:now,prepared_by:'owner',applied_at:null});
  const refundCorrection = (id: string): CustomerRefundCorrectionRecord => {const action=refund(id);return{correction_id:'refund-correction-1',signoff_id:id,invoice_id:action.invoice_id,invoice_ref:action.invoice_ref,currency:action.currency,action:'reverse',reason:'Duplicate refund entry.',reversed_on:'2026-11-22',before:action.refund!,replacement:null,credit:action.credit,payment:action.payment,invoice_total:action.invoice_total,amount_paid:action.amount_paid,amount_credited:action.amount_credited,outstanding:action.outstanding,before_balance:action.after,after_balance:action.before,prepared_at:now,prepared_by:'owner',applied_at:null};};
  view.__receptionFixture = async (method,raw) => {
    if(!method.startsWith('reception.'))return original(method,raw);
    const args=(raw??{}) as Record<string,any>;fixture.calls.push({method,args:clone(args)});let held=false;
    if(fixture.hold===method){fixture.hold=undefined;held=true;await new Promise<void>(resolve=>{fixture.release=resolve;});}
    if(fixture.fail===method||params.get('finance_fail')===method||held&&method.endsWith('.prepare'))return{error:{code:'UNAVAILABLE',message:'Financial view unavailable. Try again.'}};
    let result: unknown;
    if (method === 'reception.accounts.list') {
      accounts ??= clone((await original(method, args))!.result as { accounts: CustomerAccount[] }).accounts;
      if (params.has('paged_accounts') && !args.cursor) {
        result = {
          accounts: Array.from({ length: args.limit }, (_, i) => ({
            ...accounts![0], account_id: 'additional-account-' + (i + 1), customer: 'Business ' + (i + 1), job_ids: [],
          })),
          next_cursor: 'accounts-page-two',
        };
      } else {
        result = { accounts: params.has('accounts_empty') ? [] : accounts };
      }
    }
    else if(method==='reception.accounts.save'){const saved={account_id:args.account_id,customer:args.customer,job_ids:clone(args.job_ids),revision:args.expected_revision+1,created_at:now,updated_at:now};accounts??=clone((await original('reception.accounts.list',{}))!.result as {accounts:CustomerAccount[]}).accounts;accounts=accounts.filter(a=>a.account_id!==saved.account_id);accounts.push(saved);result=clone(saved);}
    else if(method==='reception.accounts.contact.get'||method==='reception.accounts.contact.set'){
      const old=contacts.get(args.account_id)??{format:'recued.customer-account-contact-defaults',version:1,account_id:args.account_id,revision:0,updated_at:null,contact:{}} as CustomerAccountContactDefaultsRecord;
      if(method.endsWith('.set')){const saved={...old,revision:old.revision+1,updated_at:now,contact:clone(args.contact)};contacts.set(args.account_id,saved);result=clone(saved);}else result=clone(old);
    }
    else if(method==='reception.accounts.payment.history')result={payments:params.has('payments_empty')?[]:[params.has('correction_comparison')?comparisonReceipt().payment:accountPayment(args.account_id)]};
    else if(method==='reception.accounts.payment.receipt')result=params.has('correction_comparison')?comparisonReceipt():accountReceipt('account-0');
    else if(method==='reception.accounts.payment.prepare'){
      const copy=await baseStatement(args.account_id);const payment:CustomerAccountPaymentRecord={...accountPayment(args.account_id),account_payment_id:'pending-account-payment',amount:decimal(units(args.amount)),received_on:args.received_on,method:args.method,reference:args.reference,prepared_at:now,applied_at:null,
        allocations:args.allocations.map((a:{signoff_id:string;amount:string},n:number)=>{const job=copy.jobs.find(j=>j.invoices.some(i=>i.signoff_id===a.signoff_id))!;const invoice=job.invoices.find(i=>i.signoff_id===a.signoff_id)!;return{job_id:job.job_id,signoff_id:a.signoff_id,invoice_id:invoice.invoice_id,invoice_ref:invoice.invoice_ref,payment_id:'pending-'+n,amount:decimal(units(a.amount)),before_paid:invoice.amount_paid,after_paid:decimal(units(invoice.amount_paid)+units(a.amount)),before_outstanding:invoice.outstanding,after_outstanding:decimal(units(invoice.outstanding)-units(a.amount))};})};
      result={payment,review:{account_payment_id:payment.account_payment_id,expected_plan_hash:plan,summary:`Record ${payment.amount} ${payment.currency} received.\n`+payment.allocations.map(a=>`${a.invoice_ref}: ${a.amount}; outstanding ${a.after_outstanding}`).join('\n')}};
    }
    else if(method==='reception.signoff.payment.history'){const copy=(await original(method,args))!.result as CustomerPaymentHistory;result=params.has('finance_unlinked_payment')?copy:{...copy,...liability,amount_credited:'10.0000',credit_notes:[credit(args.signoff_id)],paid_credits:[refund(args.signoff_id).credit],refunds:[refund(args.signoff_id).refund!],invoice:{...copy.invoice,outstanding:'89.8766'}};}
    else if(method==='reception.signoff.payment.receipt'){const copy=(await original(method,args))!.result as Record<string,unknown>;result={...copy,version:2,amount_credited:'10.0000',outstanding:'89.8766',...liability};}
    else if(method==='reception.signoff.invoice.credit.history')result={credits:params.has('credits_empty')?[]:[credit(args.signoff_id)]};
    else if(method==='reception.signoff.invoice.credit.copy'){const saved=credit(args.signoff_id);result={format:'recued.customer-invoice-credit',version:3,captured_at:now,copy_hash:hash,signoff_id:args.signoff_id,invoice_id:saved.invoice_id,invoice_ref:saved.invoice_ref,business_name:'Studio',customer:'Morgan Studio',currency:'GBP',credit:saved,invoice_total:'120.0000',amount_paid:'20.1234',amount_credited:'10.0000',outstanding:'89.8766',...liability} satisfies CustomerInvoiceCreditCopy;}
    else if(method==='reception.signoff.invoice.credit.prepare'){const saved={...credit(args.signoff_id),credit_id:'pending-credit',amount:args.amount,reason:args.reason,issued_on:args.issued_on,applied_at:null};result={credit:saved,review:{credit_id:saved.credit_id,expected_plan_hash:plan,summary:`Credit ${args.amount} GBP against INV-1.\n${args.reason}`}};}
    else if(method==='reception.signoff.refund.history')result={actions:params.has('refunds_empty')?[]:[refund(args.signoff_id)]};
    else if(method==='reception.signoff.refund.copy'){const action=refund(args.signoff_id);result={format:'recued.customer-refund-document',version:2,captured_at:now,document_hash:hash,action_id:action.action_id,signoff_id:args.signoff_id,invoice_id:action.invoice_id,invoice_ref:action.invoice_ref,business_name:'Studio',customer:'Morgan Studio',currency:'GBP',kind:action.kind,credit:action.credit,refund:action.refund,payment:action.payment,invoice_total:'120.0000',amount_paid:'20.1234',amount_credited:'10.0000',outstanding:'89.8766',...liability} satisfies CustomerRefundDocument;}
    else if(method==='reception.signoff.refund.prepare'){const action={...refund(args.signoff_id),action_id:'pending-refund-action',kind:args.kind,applied_at:null};result={action,review:{action_id:action.action_id,expected_plan_hash:plan,summary:`Record ${args.kind==='credit'?'a paid credit':'a refund'} of ${args.amount} GBP.\n${args.reason}`}};}
    else if(method==='reception.accounts.payment.correction.prepare'&&params.has('correction_comparison')){
      result=comparisonPreview(raw as CustomerAccountPaymentCorrectionPrepareInput);
    }
    else if(method.endsWith('.correction.prepare')||method.endsWith('.correction.history')){
      const correction=method.startsWith('reception.accounts.')?accountCorrection():method.includes('.invoice.credit.')?creditCorrection(args.signoff_id):method.includes('.refund.')?refundCorrection(args.signoff_id):paymentCorrection(args.signoff_id);
      result=method.endsWith('.history')?{corrections:params.has('finance_corrections')?[{...correction,applied_at:now-60000,run_id:'financial-review-1',actor:'owner'}]:[]}:{correction,review:{correction_id:correction.correction_id,expected_plan_hash:plan,summary:`${correction.action==='void'?'Void the recorded payment':correction.action==='reverse'?'Reverse the recorded entry':'Correct the recorded entry'}.\n${correction.reason}\nReview every amount and allocation before approving.`}};
    }
    else if(method==='reception.accounts.payment.reminders.get'||method==='reception.accounts.payment.reminders.set')result={account_id:args.account_id,revision:method.endsWith('.set')?args.expected_revision+1:0,due_at:args.due_at??null,status:args.due_at?'scheduled':'unscheduled',notified_at:null,drafted_at:null,delivery:'not_prepared'};
    else if(method==='reception.jobs.receivables'){
      const rows:CustomerReceivablesAging['rows']=[{job_id:'job-1',signoff_id:'offer-1',invoice_id:'invoice-1',invoice_ref:'INV-1',customer:'Morgan Studio',quote_label:'Drawings 1',currency:'GBP',availability:'current',due_on:'2026-10-10',days_overdue:43,bucket:'31_60',outstanding:'99.8766',refund_due:'3.0000'},
        {job_id:'job-2',signoff_id:'offer-2',invoice_id:'invoice-2',invoice_ref:'INV-2',customer:'Morgan Studio',quote_label:'Drawings 2',currency:'GBP',availability:'needs_review',bucket:'needs_review',issue:'The recorded invoice balance needs review.',due_on:null,days_overdue:null,outstanding:null,refund_due:null}];
      const found=params.has('aging_empty')?[]:rows.filter(r=>(!args.bucket||args.bucket==='all'||r.bucket===args.bucket)&&(!args.currency||r.currency===args.currency)&&(!args.search||`${r.customer} ${r.invoice_ref}`.toLowerCase().includes(args.search.toLowerCase())));
      result={format:'recued.customer-receivables-aging',version:1,captured_at:now,as_of:'2026-11-22',time_zone:'Europe/London',snapshot_hash:hash,balances:params.has('aging_empty')?[]:[{currency:'GBP',outstanding:'99.8766',overdue:'99.8766',invoice_count:1,buckets:['current','1_30','31_60','61_90','91_plus'].map(bucket=>({bucket,amount:bucket==='31_60'?'99.8766':'0.0000',invoice_count:bucket==='31_60'?1:0})),refund_due:'3.0000',refund_invoice_count:1}],currencies:['GBP'],rows:found,matching_rows:found.length,review_count:params.has('aging_empty')?0:1,complete:params.has('aging_empty'),evaluated_invoices:2,invoice_book_ready:true,notes:['Currencies are kept separate. Refund liabilities do not offset receivables.']};
    }
    else return original(method,raw);
    return{result};
  };
  setInterval(()=>view.__app?.fireMessage({type:'server_heartbeat',payload:{server_id:'fixture-server',last_seen_at:Date.now(),lifecycle_state:'running',uptime_s:120,supervisor_mode:'systemd'}}),1000);
};
