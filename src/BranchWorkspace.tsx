import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Check, PackageOpen, RefreshCw, Search } from 'lucide-react';
import { request } from './api';

export type Branch = { code:string; name:string };
export type BranchItem = { id:string; kind:string; name:string; reference:string; branchCode:string; bin:string; status:string; version:number; movable:boolean };
export type Transfer = { id:string; kind:string; itemId:string; item:string; origin:string; destination:string; note:string; dispatchedBy:string; dispatchedAt:string; receivedBy:string|null; receivedAt:string|null; bin:string|null };
export type BranchData = { branches:Branch[]; stock:BranchItem[]; transfers:Transfer[] };
type Props = { manager:boolean; onChange?:()=>Promise<void>; call?:typeof request };
export function BranchWorkspace({manager,onChange,call=request}:Props) {
  const [data,setData]=useState<BranchData|null>(null);
  const [branch,setBranch]=useState('MAIN');
  const [tab,setTab]=useState('Stock');
  const [item,setItem]=useState<BranchItem|null>(null);
  const [query,setQuery]=useState('');
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const dispatchId=useRef('');
  async function reload() {
    setBusy(true); setError('');
    try {setData(await call<BranchData>('/branches'));setItem(null);}
    catch(e){setError((e as Error).message);} finally{setBusy(false);}
  }
  useEffect(()=>{void reload();},[call]);
  async function post(path:string,body:object,message:string) {
    setBusy(true);setError('');setNotice('');
    try {
      await call(path,body);setNotice(message); setItem(null);
      setData(await call<BranchData>('/branches')); if(onChange) await onChange();
    } catch(e) {setError((e as Error).message);} finally{setBusy(false);}
  }
  function fields(e:FormEvent<HTMLFormElement>){e.preventDefault();return Object.fromEntries(new FormData(e.currentTarget));}
  const stock=data?.stock.filter(i=>i.branchCode===branch && i.status!=='InTransit') ?? [];
  const transfers=data?.transfers.filter(t=>t.origin===branch||t.destination===branch) ?? [];
  const incoming=transfers.filter(t=>t.destination===branch && !t.receivedAt);
  const label=(code:string)=>data?.branches.find(b=>b.code===code)?.name ?? code;
  const matches=stock.filter(i=>[i.name,i.reference,i.bin,i.kind].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="workshop-view" aria-busy={busy}>
    {error && <div className="error" role="alert">{error}<button className="secondary" disabled={busy} onClick={reload}>Reload</button></div>}
    {notice && <p className="ws-notice" role="status">{notice}</p>}
    {!data ? <p role="status">{busy?'Loading branch stock…':'Branch records unavailable.'}</p> : <>
      <div className="branch-toolbar"><label>Working branch <select value={branch} onChange={e=>{setBranch(e.target.value);setItem(null);setNotice('');setQuery('');}}>{data.branches.map(b=><option key={b.code} value={b.code}>{b.name} · {b.code}</option>)}</select></label><button className="secondary" disabled={busy} onClick={reload}><RefreshCw size={15}/>Refresh</button></div>
      <div className="deal-stats">{[['Stock',stock.length],['Incoming',incoming.length],['Transfers',transfers.length]].map(([name,count])=><button key={name} aria-pressed={tab===name} onClick={()=>{setTab(String(name));setItem(null);}}><span>{name}</span><strong>{count}</strong></button>)}</div>
      {tab==='Stock' && !item && <section className="card"><div className="card-heading"><h2><PackageOpen size={18}/>Stock at {label(branch)}</h2></div><div className="table-toolbar"><label className="search"><Search size={16}/><input aria-label="Search branch stock" placeholder="Vehicle, part, reference or shelf" value={query} onChange={e=>setQuery(e.target.value)}/></label></div>
        {matches.map(i=><div className="branch-line" key={i.kind+i.id}><div><strong>{i.name}</strong><small>{i.kind} · {i.reference}{i.bin && ' · '+i.bin}</small></div>{i.movable && data.branches.length>1 ? <button className="secondary" disabled={busy} onClick={()=>{dispatchId.current=crypto.randomUUID();setItem(i);setNotice('');}}>Transfer<ArrowRight size={14}/></button>:<span className="subtle">{i.status}</span>}</div>)}
        {!matches.length && <p className="panel-empty">{query?'No matching stock.':'No stock recorded at this branch.'}</p>}
        {data.branches.length===1 && <p className="panel-empty">{manager?'Add a destination branch below to start transferring stock.':'A manager can add a destination branch.'}</p>}
      </section>}
      {item && <section className="card ws-form"><h2>Dispatch {item.name}</h2><p>{item.reference} · From {label(branch)}</p><form onSubmit={e=>{const values=fields(e);void post('/branches/transfers',{...values,requestId:dispatchId.current,kind:item.kind,itemId:item.id,origin:branch,version:item.version},'Dispatched. Confirm physical arrival from the destination branch.');}}><div className="form-grid"><label>Destination<select name="destination" defaultValue="" required><option disabled value="">Select branch</option>{data.branches.filter(b=>b.code!==branch).map(b=><option key={b.code} value={b.code}>{b.name}</option>)}</select></label><label className="span-2">Dispatch note<textarea minLength={3} maxLength={400} name="note" required/></label></div><button className="primary" disabled={busy}>Confirm dispatch</button><button type="button" className="secondary" onClick={()=>setItem(null)}>Cancel</button></form></section>}
      {tab!=='Stock' && <section className="card ws-form"><h2>{tab==='Incoming'?'Confirm incoming stock':'Transfer history'}</h2>{(tab==='Incoming'?incoming:transfers).map(t=><article className="branch-event" key={t.id}><div className="ws-title"><h3>{t.item}</h3><span className="status">{t.receivedAt?'Received':'In transit'}</span></div><p>{label(t.origin)} → {label(t.destination)}</p><p>{t.note}</p><small>Dispatched by {t.dispatchedBy} · {new Date(t.dispatchedAt).toLocaleString()}</small>
        {t.receivedAt && <p>Received by {t.receivedBy} · {new Date(t.receivedAt).toLocaleString()}{t.bin && ' · '+t.bin}</p>}
        {!t.receivedAt && tab==='Incoming' && <form onSubmit={e=>{const values=fields(e);void post('/branches/transfers/'+t.id+'/receipt',{...values,destination:branch},'Receipt confirmed. Stock is now at '+label(branch)+'.');}}>{t.kind==='Part' && <div className="form-grid"><label>Receiving shelf or bin<input name="bin" required maxLength={80}/></label></div>}<button className="primary" disabled={busy}><Check size={16}/>Confirm receipt</button></form>}</article>)}
        {!(tab==='Incoming'?incoming:transfers).length && <p>{tab==='Incoming'?'No deliveries awaiting receipt.':'No transfers recorded for this branch.'}</p>}</section>}
      {manager && tab==='Stock' && !item && <details className="card ws-form branch-create"><summary>Add a branch</summary><form onSubmit={e=>{const values=fields(e);void post('/branches',values,'Branch added.');}}><div className="form-grid"><label>Branch name<input name="name" minLength={2} maxLength={80} required/></label><label>Branch code<input name="code" pattern="[A-Za-z0-9\-]{2,16}" required/></label></div><button className="primary" disabled={busy}>Add branch</button></form></details>}
    </>}
  </div>;
}
