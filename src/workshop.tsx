import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, CalendarDays, Check, ClipboardList, PackageOpen, Plus, RefreshCw, Search } from 'lucide-react';
import { date, localToday, money, request } from './api';
import { WorkshopSettlement, type Invoice } from './WorkshopSettlement';
import './workshop.css';

type Row = { stage: string; balance: number | null; number: string | null; id: string; customer: string; vehicle: string; registration: string; bookingDate: string; bookingTime: string; status: string };
type Stock = { id: string; name: string; code: string; location: string; sourceVehicle: string; status: string; version: number };
type Line = { partId: string; name: string; code: string; issuedAt: string | null; issueCost: number };
type Job = Row & { version: number; concern: string; findings: string; work: string; estimate: number; parts: Line[] };
type RecordView = { job: Job; invoice: Invoice | null; history: { action: string; actor: string; detail: string; createdAt: string }[] };
const stages = ['Booked', 'Awaiting approval', 'Approved', 'In progress', 'Declined', 'Completed', 'Awaiting payment', 'Ready for collection', 'Collected'];
const badge = (status: string) => <span className={'status workshop-status ws-' + status.split(' ')[0].toLowerCase()}>{status}</span>;
const appointment = (row: Row) => date(row.bookingDate) + ' · ' + row.bookingTime.slice(0, 5);

export function Workshop({onStockChange, role}: {onStockChange: () => Promise<void>; role: string}) {
  const financeDesk = role === 'Finance';
  const finance = financeDesk || ['Owner','Manager'].includes(role);
  const queueTitle = financeDesk ? 'Workshop billing queue' : 'Booking queue';
  const [rows, setRows] = useState<Row[]>([]);
  const [record, setRecord] = useState<RecordView | null>(null);
  const [stock, setStock] = useState<Stock[]>([]);
  const [booking, setBooking] = useState(false);
  const [revision, setRevision] = useState(false);
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [partQuery, setPartQuery] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const bookingId = useRef('');
  const job = record?.job;
  async function load(id?: string) {
    const [list, detail, parts] = await Promise.all([
      request<Row[]>('/workshop'),
      id ? request<RecordView>('/workshop/' + id) : Promise.resolve(null),
      id ? request<Stock[]>('/parts') : Promise.resolve([])
    ]);
    setRows(list); setRecord(detail); setStock(parts); setPartQuery(''); setRevision(false);
  }
  async function open(id?: string) {
    setBusy(true); setError(''); setNotice('');
    try { await load(id); setBooking(false); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  useEffect(() => { void open(); }, []);
  async function save(path: string, body: object, id: string, message: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await request('/workshop' + path, body);
      setNotice(message); setBooking(false);
      await load(id);
      if (path.endsWith('/issue')) await onStockChange();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  function submit(e: FormEvent<HTMLFormElement>, action: string) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const fields = Object.fromEntries(form);
    if (action === 'book') {
      void save('', {...fields, id: bookingId.current, bookingTime: fields.bookingTime + ':00'}, bookingId.current, 'Booking created.');
    } else if (job) {
      const body = action === 'inspection' ? {...fields, estimate: Number(fields.estimate), partIds: form.getAll('partIds')} : fields;
      void save('/' + job.id + '/' + action, {...body, version: job.version}, job.id,
        action === 'inspection' ? 'Inspection submitted for customer approval.' : action === 'approval' ? 'Customer decision recorded.' : 'Workshop job completed.');
    }
  }
  const visible = rows.filter(r => (!financeDesk || ['Completed','Invoiced','Collected'].includes(r.status)) && (!filter || r.stage === filter) && [r.vehicle,r.customer,r.registration,r.number].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const canInspect = !financeDesk && job && (job.status === 'Booked' || revision);
  return <div className="workshop-view" aria-busy={busy}>
    {error && <div className="error" role="alert">{error}<button className="secondary" disabled={busy} onClick={() => open(job?.id)}>Reload records</button></div>}
    {notice && <p className="ws-notice" role="status">{notice}</p>}
    {busy && <p role="status" className="subtle">Updating workshop records…</p>}
    {(booking || job) && <button className="back-link" disabled={busy} onClick={() => open()}><ArrowLeft size={15}/> {queueTitle}</button>}
    {booking ? <section className="card ws-form"><h2>Book a customer vehicle</h2><form onSubmit={e => submit(e,'book')}><div className="form-grid">
      <label>Customer name<input name="customer" required maxLength={120} autoFocus/></label>
      <label>Vehicle make and model<input name="vehicle" required maxLength={120}/></label>
      <label>Registration or chassis<input name="registration" required maxLength={40}/></label>
      <label>Booking date<input name="bookingDate" type="date" defaultValue={localToday()} required/></label>
      <label>Workshop time<input name="bookingTime" type="time" required/></label>
      <label className="span-2">Customer concern<textarea name="concern" minLength={3} maxLength={500} required/></label>
    </div><button className="primary" disabled={busy}><CalendarDays size={16}/>Create booking</button></form></section>
    : job && record ? <div className="ws-columns"><div>
      <section className="card ws-form"><div className="ws-title"><h2>{job.vehicle}</h2>{badge(record.invoice?.stage ?? job.status)}</div><p>{job.customer} · {job.registration}</p><p><CalendarDays size={15}/> {appointment(job)}</p><h3>Customer concern</h3><p>{job.concern}</p></section>
      <WorkshopSettlement key={job.id + job.version} job={job} invoice={record.invoice} finance={finance} technician={!financeDesk} busy={busy} save={save}/>
      {job.findings && !canInspect && <section className="card ws-form"><h2>Inspection and estimate</h2><h3>Findings</h3><p>{job.findings}</p><h3>Proposed work</h3><p>{job.work}</p><h3>Estimated customer total</h3><p>{money(job.estimate)}</p>
        {!financeDesk && ['Approved','Declined','Awaiting approval'].includes(job.status) && <button className="secondary" disabled={busy} onClick={() => setRevision(true)}>Revise inspection</button>}</section>}
      {canInspect && <section className="card ws-form"><h2>Inspect vehicle</h2><form key={job.version} onSubmit={e => submit(e,'inspection')}><div className="form-grid">
        <label className="span-2">Inspection findings<textarea name="findings" defaultValue={job.findings} required minLength={3} maxLength={1000}/></label>
        <label className="span-2">Proposed work<textarea name="work" defaultValue={job.work} required minLength={3} maxLength={1000}/></label>
        <label>Estimated total (ZMW)<input name="estimate" type="number" min="0" max="999999999.99" step="0.01" defaultValue={job.estimate} required/></label></div>
        <fieldset><legend>Parts for customer approval</legend><label className="ws-search"><Search size={16}/><input aria-label="Find parts for inspection" value={partQuery} onChange={e => setPartQuery(e.target.value)} placeholder="Search part, donor or shelf"/></label>
        <div className="ws-picker">{stock.filter(p => p.status === 'Available').map(p => <label key={p.id} hidden={![p.name,p.code,p.sourceVehicle,p.location].join(' ').toLowerCase().includes(partQuery.toLowerCase())}>
          <input type="checkbox" name="partIds" value={p.id} defaultChecked={job.parts.some(line => line.partId === p.id)}/><span><strong>{p.name}</strong><small>{p.code} · {p.sourceVehicle} · {p.location}</small></span></label>)}</div>
        {!stock.some(p => p.status === 'Available' && [p.name,p.code,p.sourceVehicle,p.location].join(' ').toLowerCase().includes(partQuery.toLowerCase())) && <p>No matching available parts.</p>}
        </fieldset><p className="subtle">Listed parts stay available until issued. A revised inspection needs a fresh customer decision.</p><button className="primary" disabled={busy}>Submit for approval<ArrowRight size={16}/></button>
        {revision && <button type="button" className="secondary" onClick={() => setRevision(false)}>Cancel revision</button>}</form></section>}
      {!financeDesk && job.status === 'Awaiting approval' && !revision && <section className="card ws-form"><h2>Record customer decision</h2><form onSubmit={e => submit(e,'approval')}><div className="form-grid">
        <label>Decision<select name="decision" defaultValue="" required><option value="" disabled>Select decision</option><option>Approved</option><option>Declined</option></select></label>
        <label>Customer representative<input name="name" required maxLength={120}/></label>
        <label>Confirmed via<select name="method"><option>Phone</option><option>In person</option><option>Written</option></select></label>
        <label className="span-2">Confirmation note or reference<textarea name="reference" required minLength={3} maxLength={300}/></label></div><button className="primary" disabled={busy}>Record decision</button></form></section>}
      {!revision && job.parts.length > 0 && <section className="card ws-form"><h2>Workshop parts</h2>{job.parts.map(line => {
        const part = stock.find(p => p.id === line.partId);
        const mayIssue = !financeDesk && ['Approved','In progress'].includes(job.status);
        return <div className="ws-line" key={line.partId}><PackageOpen size={18}/><div><strong>{line.name}</strong><small>{line.code} · {part?.sourceVehicle} · {part?.location}</small></div>
          {line.issuedAt ? <span>Issued · {money(line.issueCost)}</span> : part?.status !== 'Available' ? <span>Unavailable</span> : mayIssue && part ? <button className="secondary" disabled={busy} onClick={() => save('/' + job.id + '/issue',{version:job.version,partId:part.id,partVersion:part.version},job.id,'Part issued to this job.')}>Issue part</button> : <span>Unissued</span>}</div>;
      })}<p>Issued at cost <strong>{money(job.parts.reduce((total,p) => total + p.issueCost,0))}</strong></p></section>}
      {!financeDesk && !revision && ['Approved','In progress'].includes(job.status) && <section className="card ws-form"><h2>Complete job</h2><form onSubmit={e => submit(e,'complete')}><div className="form-grid"><label className="span-2">Work completed and any unused parts<textarea name="note" required minLength={3} maxLength={500}/></label></div><button className="primary" disabled={busy}><Check size={16}/>Mark completed</button></form></section>}
    </div><aside className="card ws-form ws-history"><h2>Job history</h2>{record.history.map((item,i) => <article key={i}><strong>{item.action}</strong><p>{item.detail}</p><small>{item.actor} · {new Date(item.createdAt).toLocaleString()}</small></article>)}</aside></div>
    : <section className="card"><div className="card-heading"><h2><ClipboardList size={20}/>{queueTitle}</h2><div className="button-row"><button className="secondary" aria-label="Refresh booking queue" disabled={busy} onClick={() => open()}><RefreshCw size={16}/></button>{!financeDesk && <button className="primary" disabled={busy} onClick={() => { bookingId.current=crypto.randomUUID(); setBooking(true); setNotice(''); }}><Plus size={16}/>Book vehicle</button>}</div></div>
      <div className="table-toolbar"><label className="search"><Search size={16}/><input aria-label="Search workshop bookings" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Vehicle, customer or registration"/></label><label className="filter"><select aria-label="Booking status" value={filter} onChange={e=>setFilter(e.target.value)}><option value="">All statuses</option>{(financeDesk ? stages.slice(5) : stages).map(s=><option key={s}>{s}</option>)}</select></label></div>
      {visible.map(row=><button key={row.id} className="ws-queue-row" disabled={busy} onClick={()=>open(row.id)}><div><strong>{row.vehicle}</strong><small>{row.registration} · {row.customer}</small></div><span>{row.number ? <>{row.number}<small>Balance {money(row.balance ?? 0)}</small></> : appointment(row)}</span>{badge(row.stage)}<ArrowRight size={16}/></button>)}
      {!busy && !error && !visible.length && <div className="empty"><CalendarDays size={28}/><h3>{financeDesk ? 'No matching billing records' : rows.length ? 'No matching bookings' : 'No workshop bookings yet'}</h3><p>{financeDesk ? 'Completed jobs appear here for invoicing, payment and collection.' : rows.length ? 'Change the search or status filter.' : 'Book a customer vehicle to start its inspection record.'}</p></div>}</section>}
  </div>;
}
