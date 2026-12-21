import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, CarFront, RefreshCw, Search } from 'lucide-react';
import { request, money, date } from './api';
import './dealership.css';

type Row = { id: string; vehicle: string; registration: string; chassis: string; stage: string; version: number; buyer: string | null; number: string | null; balance: number | null; askingPrice: number | null };
type Receipt = { id: string; amount: number; method: string; reference: string; actor: string; at: string };
type Deal = { preparation: string; listing: string; askingPrice: number; salePrice: number; saleCost: number; soldAt: string | null; handoverAt: string | null; recipient: string; receipts: Receipt[] };
type RecordView = { row: Row; cost: number; acquisitionCost: number; paid: number; deal: Deal | null; history: {action:string;detail:string;actor:string;createdAt:string}[] };
type Action = 'prepare' | 'listing' | 'sale' | 'payments' | 'handover';
const stages = ['Preparation','Ready to list','Listed','Awaiting payment','Ready for handover','Handed over'];
const methods: Record<string,string> = { Cash:'Cash', BankTransfer:'Bank transfer', MobileMoney:'Mobile money', Card:'Card' };
const notices: Record<Action,string> = { prepare:'Preparation recorded.', listing:'Listing saved.', sale:'Sale recorded.', payments:'Payment recorded.', handover:'Vehicle handed over.' };

export function DealershipWorkspace({role,refreshStock,openVehicle}: {role:string;refreshStock:()=>Promise<void>;openVehicle:(id:string)=>void}) {
  const [rows,setRows] = useState<Row[]>([]);
  const [record,setRecord] = useState<RecordView|null>(null);
  const [busy,setBusy] = useState(true);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState('');
  const financeOnly = role === 'Finance';
  const canReceive = ['Owner','Manager','Finance'].includes(role);
  async function load(id?:string) {
    const [list,detail] = await Promise.all([request<Row[]>('/dealership'),id ? request<RecordView>('/dealership/'+id) : Promise.resolve(null)]);
    setRows(list); setRecord(detail);
  }
  async function open(id?:string) {
    setBusy(true); setNotice(''); setError('');
    try { await load(id); } catch(e) {setError((e as Error).message);} finally {setBusy(false);}
  }
  useEffect(()=>{void open();},[]);
  async function save(action:Action, body:object) {
    if (!record) return;
    setBusy(true); setNotice(''); setError('');
    try {
      await request('/dealership/'+record.row.id+'/'+action,{...body,version:record.row.version});
      setNotice(notices[action]); await load(record.row.id); await refreshStock();
    } catch(e) {setError((e as Error).message);} finally {setBusy(false);}
  }
  const queue = rows.filter(r=>!financeOnly || r.balance !== null);
  const visible = queue.filter(r=>(!filter || r.stage===filter) && [r.vehicle,r.chassis,r.registration,r.buyer,r.number].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="workshop-view" aria-busy={busy}>
    {error && <div className="error" role="alert">{error}<button className="secondary" disabled={busy} onClick={()=>open(record?.row.id)}>Refresh record</button></div>}
    {notice && <p className="ws-notice" role="status">{notice}</p>}
    {busy && <p role="status" className="subtle">Loading dealership records…</p>}
    {record ? <><button className="back-link" disabled={busy} onClick={()=>open()}><ArrowLeft size={15}/>Dealership queue</button>
      <DealRecord key={record.row.id+record.row.version} data={record} sales={!financeOnly} finance={canReceive} busy={busy} save={save} openVehicle={openVehicle}/>
    </> : <>
      <div className="deal-stats">{(financeOnly ? ['Awaiting payment','Ready for handover','Handed over'] : ['Preparation','Listed','Ready for handover']).map(s=>
        <button key={s} aria-pressed={filter===s} onClick={()=>setFilter(filter===s?'':s)}><span>{s}</span><strong>{queue.filter(r=>r.stage===s).length}</strong></button>)}</div>
      <section className="card"><div className="card-heading"><h2><CarFront size={20}/>{financeOnly?'Vehicle settlements':'Dealership stock and sales'}</h2><button className="secondary" disabled={busy} onClick={()=>open()}><RefreshCw size={15}/>Refresh</button></div>
        <div className="table-toolbar"><label className="search"><Search size={16}/><input aria-label="Search dealership" placeholder="Vehicle, chassis, buyer or sale reference" value={query} onChange={e=>setQuery(e.target.value)}/></label>
          <label className="filter"><select aria-label="Deal stage" value={filter} onChange={e=>setFilter(e.target.value)}><option value="">All stages</option>{(financeOnly ? stages.slice(3) : stages).map(s=><option key={s}>{s}</option>)}</select></label></div>
        {visible.map(r=><button className="ws-queue-row" key={r.id} disabled={busy} onClick={()=>open(r.id)}><div><strong>{r.vehicle}</strong><small>{r.registration || r.chassis}{r.buyer && ' · '+r.buyer}</small></div><span>{r.balance!==null ? 'Balance '+money(r.balance) : r.askingPrice ? 'Asking '+money(r.askingPrice) : '—'}</span><span className="status workshop-status">{r.stage}</span><ArrowRight size={16}/></button>)}
        {!busy && !error && !visible.length && <div className="empty"><CarFront size={28}/><h3>{queue.length?'No matching vehicles':financeOnly?'No vehicle sales to settle':'No resale vehicles yet'}</h3><p>{queue.length?'Change the stage or search term.':financeOnly?'Recorded vehicle sales appear here for payment.':'Choose a resale route for an owned vehicle in assessment.'}</p></div>}
      </section></>}
  </div>;
}

function DealRecord({data,sales,finance,busy,save,openVehicle}: {data:RecordView;sales:boolean;finance:boolean;busy:boolean;save:(action:Action,body:object)=>Promise<void>;openVehicle:(id:string)=>void}) {
  const {row,deal}=data;
  const [editListing,setEditListing]=useState(false);
  const [method,setMethod]=useState('Cash');
  const requestId=useRef(crypto.randomUUID());
  function submit(e:FormEvent<HTMLFormElement>,action:Action) {
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    const values = Object.fromEntries(form);
    let payload:object = values;
    if(action==='prepare') payload={...values,cost:Number(values.cost)};
    if(action==='listing') payload={...values,askingPrice:Number(values.askingPrice)};
    if(action==='sale') payload={...values,price:Number(values.price)};
    if(action==='payments') payload={...values,method,amount:Number(values.amount),requestId:requestId.current};
    void save(action,payload);
  }
  return <div className="ws-columns"><div>
    <section className="card ws-form"><div className="ws-title"><h2>{row.vehicle}</h2><span className="status workshop-status">{row.stage}</span></div><p>{row.chassis}{row.registration && ' · '+row.registration}</p>
      <dl className="ws-amounts"><div><dt>Acquisition cost</dt><dd>{money(data.acquisitionCost)}</dd></div><div><dt>Additional vehicle costs</dt><dd>{money(data.cost-data.acquisitionCost)}</dd></div><div><dt>Total recorded cost</dt><dd>{money(data.cost)}</dd></div></dl>
      <button className="text-button" onClick={()=>openVehicle(row.id)}>Open vehicle ledger<ArrowRight size={14}/></button></section>
    {sales && row.stage==='Preparation' && <section className="card ws-form"><h2>Complete vehicle preparation</h2><form onSubmit={e=>submit(e,'prepare')}><div className="form-grid"><label className="span-2">Condition and work completed<textarea name="note" minLength={3} maxLength={600} required/></label><label>Additional preparation cost (ZMW)<input type="number" name="cost" min="0" max="999999999.99" step="0.01" defaultValue="0" required/></label></div><p className="subtle">Enter only costs that have not already been recorded in the vehicle ledger.</p><button className="primary" disabled={busy}>Mark ready to list</button></form></section>}
    {sales && (row.stage==='Ready to list' || editListing) && <section className="card ws-form"><h2>{editListing?'Revise listing':'List vehicle'}</h2><form onSubmit={e=>submit(e,'listing')}><div className="form-grid"><label className="span-2">Listing description<textarea name="description" defaultValue={deal?.listing} minLength={3} maxLength={1000} required/></label><label>Asking price (ZMW)<input type="number" name="askingPrice" min=".01" max="999999999.99" step=".01" defaultValue={deal?.askingPrice || ''} required/></label></div><button className="primary" disabled={busy}>Save dealership listing</button>{editListing && <button type="button" className="secondary" onClick={()=>setEditListing(false)}>Cancel</button>}</form></section>}
    {deal?.listing && !editListing && <section className="card ws-form"><h2>Listing</h2><p>{deal.listing}</p><p>Asking price <strong>{money(deal.askingPrice)}</strong></p>{sales && row.stage==='Listed' && <button className="secondary" onClick={()=>setEditListing(true)}>Revise listing</button>}</section>}
    {sales && row.stage==='Listed' && !editListing && <section className="card ws-form"><h2>Record vehicle sale</h2><form onSubmit={e=>submit(e,'sale')}><div className="form-grid"><label>Buyer name<input name="buyer" required minLength={2} maxLength={120}/></label><label>Agreed sale price (ZMW)<input name="price" type="number" min=".01" step=".01" max="999999999.99" defaultValue={deal?.askingPrice} required/></label></div><button className="primary" disabled={busy}>Confirm sale</button></form></section>}
    {deal?.soldAt && <section className="card ws-form"><h2>Vehicle sale</h2><p>{row.buyer} · {date(deal.soldAt)}</p><small>{row.number}</small><dl className="ws-amounts">
      <div><dt>Sale price</dt><dd>{money(deal.salePrice)}</dd></div><div><dt>Cost at sale</dt><dd>{money(deal.saleCost)}</dd></div><div><dt>Gross margin</dt><dd>{money(deal.salePrice-deal.saleCost)}</dd></div><div><dt>Received</dt><dd>{money(data.paid)}</dd></div><div><dt>Balance due</dt><dd>{money(row.balance ?? 0)}</dd></div></dl>
      {deal.receipts.length>0 && <><h3>Payment history</h3>{deal.receipts.map(p=><div className="ws-payment" key={p.id}><div><strong>{methods[p.method]}</strong><small>{date(p.at)} · {p.actor} {p.reference}</small></div><strong>{money(p.amount)}</strong></div>)}</>}</section>}
    {finance && row.stage==='Awaiting payment' && <section className="card ws-form"><h2>Record payment</h2><form onSubmit={e=>submit(e,'payments')}><div className="form-grid"><label>Amount received (ZMW)<input type="number" name="amount" min=".01" max={row.balance ?? 0} step=".01" required/></label><label>Method<select value={method} onChange={e=>setMethod(e.target.value)}>{Object.entries(methods).map(([v,text])=><option key={v} value={v}>{text}</option>)}</select></label><label className="span-2">Payment reference{method==='Cash' && ' (optional)'}<input name="reference" maxLength={120} minLength={method==='Cash'?undefined:2} required={method!=='Cash'}/></label></div><button className="primary" disabled={busy}>Record payment</button></form></section>}
    {sales && row.stage==='Ready for handover' && <section className="card ws-form"><h2>Confirm physical handover</h2><form onSubmit={e=>submit(e,'handover')}><div className="form-grid"><label>Person receiving vehicle<input name="recipient" minLength={2} maxLength={120} required/></label></div><button className="primary" disabled={busy}>Confirm handover</button></form></section>}
    {deal?.handoverAt && <section className="card ws-form"><h2>Vehicle handover</h2><p>{deal.recipient} received the vehicle on {new Date(deal.handoverAt).toLocaleString()}.</p></section>}
    </div><aside className="card ws-form ws-history"><h2>Vehicle history</h2>{data.history.length ? data.history.map((e,i)=><article key={i}><strong>{e.action}</strong><p>{e.detail}</p><small>{e.actor} · {new Date(e.createdAt).toLocaleString()}</small></article>) : <p>No recorded activity yet.</p>}</aside></div>;
}
