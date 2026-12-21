import { useRef, useState, type FormEvent } from 'react';
import { Banknote, Check, Printer, ReceiptText } from 'lucide-react';
import { date, money } from './api';

type Payment = { id: string; amount: number; method: string; reference: string; receivedAt: string; receivedBy: string };
export type Invoice = {
  number: string; customer: string; vehicle: string; registration: string; description: string; issuedAt: string; issuedBy: string;
  total: number; paid: number; balance: number; stage: string; payments: Payment[]; collectedAt: string | null; collectedBy: string | null; releasedBy: string | null
};
type Props = {
  job: { id: string; version: number; estimate: number; work: string; status: string };
  invoice: Invoice | null; busy: boolean; finance: boolean; technician: boolean;
  save: (path: string, body: object, id: string, message: string) => Promise<void>;
};
const methods: Record<string,string> = { Cash: 'Cash', MobileMoney: 'Mobile money', BankTransfer: 'Bank transfer', Card: 'Card' };

export function WorkshopSettlement({ job, invoice, finance, technician, busy, save }: Props) {
  const paymentKey = useRef(crypto.randomUUID());
  const [method, setMethod] = useState('Cash');
  function submit(event: FormEvent<HTMLFormElement>, action: string) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    let body: object; let message: string;
    if (action === 'invoice') {
      body = { total: Number(fields.total), description: fields.description }; message = 'Workshop invoice issued.';
    } else if (action === 'payments') {
      body = { amount: Number(fields.amount), method, reference: fields.reference, requestId: paymentKey.current }; message = 'Payment recorded.';
    } else {
      body = { recipient: fields.recipient }; message = 'Vehicle collection confirmed.';
    }
    void save('/' + job.id + '/' + action, {...body, version: job.version}, job.id, message);
  }
  if (!invoice) return job.status === 'Completed' && <section className="card ws-form">
    <h2>{finance ? 'Issue workshop invoice' : 'Awaiting invoice'}</h2>
    <p>Approved estimate <strong>{money(job.estimate)}</strong></p>
    {finance ? <form onSubmit={e => submit(e,'invoice')}><div className="form-grid">
      <label className="span-2">Work and parts billed<textarea name="description" required minLength={3} maxLength={1000} defaultValue={job.work}/></label>
      <label>Final total (ZMW)<input name="total" type="number" min="0" max={job.estimate} step="0.01" required defaultValue={job.estimate}/></label>
    </div><button className="primary" disabled={busy}><ReceiptText size={16}/>Issue invoice</button></form> : <p>Finance can invoice this completed job.</p>}
  </section>;
  return <>
    <section className="card ws-form"><div className="ws-title"><h2>Workshop invoice</h2><button className="secondary" onClick={() => window.print()}><Printer size={16}/>Print</button></div>
      <div className="print-document ws-document"><small>AutoHub · Local demonstration invoice</small><h2>{invoice.number}</h2>
        <p>{invoice.customer} · {invoice.vehicle} · {invoice.registration}</p><p>Issued {date(invoice.issuedAt)} · {invoice.issuedBy}</p>
        <h3>Work and parts billed</h3><p>{invoice.description}</p><dl className="ws-amounts">
          <div><dt>Invoice total</dt><dd>{money(invoice.total)}</dd></div><div><dt>Payments received</dt><dd>{money(invoice.paid)}</dd></div><div><dt>Balance due</dt><dd>{money(invoice.balance)}</dd></div>
        </dl>
        {invoice.payments.length > 0 && <><h3>Payment history</h3>{invoice.payments.map(p => <div className="ws-payment" key={p.id}><div><strong>{methods[p.method]}</strong><small>{date(p.receivedAt)} · {p.receivedBy}{p.reference && ' · ' + p.reference}</small></div><strong>{money(p.amount)}</strong></div>)}</>}
      </div></section>
    {finance && invoice.balance > 0 && <section className="card ws-form"><h2>Record payment</h2><form onSubmit={e => submit(e,'payments')}><div className="form-grid">
      <label>Amount received (ZMW)<input name="amount" type="number" min="0.01" step="0.01" max={invoice.balance} required/></label>
      <label>Payment method<select value={method} onChange={e => setMethod(e.target.value)}>{Object.entries(methods).map(([key,text]) => <option key={key} value={key}>{text}</option>)}</select></label>
      <label className="span-2">Payment reference{method === 'Cash' && ' (optional)'}<input name="reference" required={method !== 'Cash'} minLength={method === 'Cash' ? undefined : 2} maxLength={120}/></label></div>
      <button className="primary" disabled={busy}><Banknote size={16}/>Record payment</button></form></section>}
    <section className="card ws-form"><h2>Vehicle collection</h2>
      {invoice.collectedAt ? <p>Collected by <strong>{invoice.collectedBy}</strong> on {new Date(invoice.collectedAt).toLocaleString()}. Released by {invoice.releasedBy}.</p>
        : invoice.balance > 0 ? <p>{money(invoice.balance)} remains due before collection.</p>
        : technician ? <form onSubmit={e => submit(e,'collection')}><p>The invoice is settled. Confirm handover when the vehicle is collected.</p><div className="form-grid"><label>Person receiving vehicle<input name="recipient" required minLength={2} maxLength={120}/></label></div><button className="primary" disabled={busy}><Check size={16}/>Confirm collection</button></form>
        : <p>Paid in full. The vehicle is ready for technician handover.</p>}
    </section>
  </>;
}
