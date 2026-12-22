import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDownLeft, ArrowRight, ArrowUpRight, CarFront, Check, CheckCircle2, ChevronRight, CircleHelp, Coins, LayoutDashboard, LogOut, Plus, Search, SlidersHorizontal, Wrench, X, Activity, PackageOpen } from 'lucide-react';
import { request, session, money, label, date, localToday, type Vehicle, type Detail, type Session } from './api';
import { InventoryWorkspace, VehicleOutcome, type InventorySummary } from './inventory';
import { BranchWorkspace } from './BranchWorkspace';
import { DealershipWorkspace } from './DealershipWorkspace';
import { Workshop } from './workshop';
import './styles.css';
import './operations.css';
import { OperationsOverview } from './OperationsOverview';

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} onClose={onClose} onClick={e => { if (e.target === ref.current) onClose(); }}><div className="dialog-head"><div><span className="eyebrow">AUTOHUB WORKSPACE</span><h2>{title}</h2></div><button className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={20}/></button></div>{children}</dialog>;
}

function landingPage(role?: string) {
  if (role === 'Technician' || role === 'Finance') return 'workshop';
  if (role === 'PartsClerk') return 'parts';
  if (role === 'Sales') return 'sales';
  return role === 'Clerk' ? 'vehicles' : 'overview';
}

function App() {
  const [auth, setAuth] = useState<Session | null>(null);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [stockSummary, setStockSummary] = useState<InventorySummary | null>(null);
  const [page, setPage] = useState('overview');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('All statuses');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [modal, setModal] = useState<'vehicle' | 'cost' | 'status' | 'route' | 'help' | null>(null);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const canManage = auth?.user?.role === 'Owner' || auth?.user?.role === 'Manager';

  async function refresh() { const [v, s] = await Promise.all([request<Vehicle[]>('/vehicles'), request<InventorySummary>('/inventory-summary')]); setVehicles(v); setStockSummary(s); }
  useEffect(() => { session().then(async s => { setAuth(s); setPage(landingPage(s.user?.role)); if (s.authenticated) await refresh(); }).catch(e => setError(e.message)).finally(() => setLoading(false)); }, []);
  useEffect(() => { if (notice) { const timer = setTimeout(() => setNotice(''), 5000); return () => clearTimeout(timer); } }, [notice]);
  function navigate(next: string) { setPage(next); setDetail(null); setQuery(''); setStatusFilter('All statuses'); setError(''); }
  function openModal(next: typeof modal) { setFormError(''); setModal(next); }
  async function openVehicle(id: string) {
    setError(''); setBusy(true);
    try { setDetail(await request<Detail>(`/vehicles/${id}`)); setPage('vehicles'); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError('');
    const data = new FormData(e.currentTarget);
    try { await request('/login', { email: data.get('email'), password: data.get('password') }); const signedIn = await session(); setAuth(signedIn); setPage(landingPage(signedIn.user?.role)); await refresh(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  async function logout() {
    setBusy(true); setError('');
    try { await request('/logout', {}); setVehicles([]); setStockSummary(null); setDetail(null); setPage('overview'); setQuery(''); setModal(null); setAuth(await session()); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setFormError('');
    const data = Object.fromEntries(new FormData(e.currentTarget));
    try {
      if (modal === 'vehicle') {
        const created = await request<Detail>('/vehicles', { ...data, year: Number(data.year), acquisitionCost: Number(data.acquisitionCost) });
        setDetail(created); setPage('vehicles'); setNotice('Vehicle added to your register.');
      } else if (detail && modal === 'cost') {
        setDetail(await request<Detail>(`/vehicles/${detail.vehicle.id}/costs`, { ...data, amount: Number(data.amount), version: detail.vehicle.version })); setNotice('Cost recorded in the vehicle ledger.');
      } else if (detail && modal === 'route') {
        setDetail(await request<Detail>(`/vehicles/${detail.vehicle.id}/route`, { ...data, version: detail.vehicle.version })); setNotice('Processing route updated.');
      } else if (detail && modal === 'status') {
        setDetail(await request<Detail>(`/vehicles/${detail.vehicle.id}/status`, { ...data, version: detail.vehicle.version })); setNotice('Vehicle status updated.');
      }
      setModal(null); await refresh();
    } catch (e) { setFormError((e as Error).message); }
    finally { setBusy(false); }
  }
  function exportVehicles() {
    const cell = (value: unknown) => { const text = String(value); return `"${(/^[=+@\-\t\r]/.test(text) ? "'" : '') + text.replaceAll('"', '""')}"`; };
    const rows: unknown[][] = [['Make', 'Model', 'Year', 'Chassis', 'Status', 'Route', 'Acquisition cost (ZMW)', 'Additional cost (ZMW)', 'Recorded cost (ZMW)'], ...filtered.map(v => [v.make, v.model, v.year, v.chassis, label(v.status), label(v.route), v.acquisitionCost, v.additionalCost, v.totalCost])];
    const url = URL.createObjectURL(new Blob(['\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'autohub-vehicles.csv'; a.click(); URL.revokeObjectURL(url);
  }
  const filtered = vehicles.filter(v => `${v.make} ${v.model} ${v.chassis} ${v.registration} ${v.supplier}`.toLowerCase().includes(query.toLowerCase()) && (statusFilter === 'All statuses' || v.status === statusFilter));
  const visibleVehicles = page === 'overview' ? filtered.slice(0, 5) : filtered;
  const chosen = detail?.vehicle;
  const statuses = [...new Set(vehicles.map(v => v.status))];
  const day = date(localToday());
  const modulePage = ['dismantling', 'parts', 'sales'].includes(page);
  const moduleLabels: Record<string, string> = { branches: 'Branches', dealership: 'Dealership', workshop: 'Workshop', dismantling: 'Dismantling', parts: 'Parts inventory', sales: 'Counter sales' };
  const department = ({ branches: canManage ? 'Branch management' : 'Warehouse', dealership: auth?.user?.role === 'Finance' ? 'Finance workspace' : 'Vehicle sales', workshop: auth?.user?.role === 'Finance' ? 'Finance workspace' : 'Technician workspace', overview: 'Management', vehicles: 'Acquisition', dismantling: 'Yard operations', parts: 'Warehouse', sales: 'Sales desk', activity: 'Record history' } as Record<string,string>)[page];

  if (loading) return <div className="loading"><div className="brand-mark"><CarFront/></div><p>Opening your workspace…</p></div>;
  if (!auth?.authenticated) return <div className="login-page"><section className="login-story"><div className="brand"><div className="brand-mark"><CarFront size={24}/></div><span>AutoHub<span className="brand-dot">.</span></span></div><div className="login-workflow"><h1>Automotive<br/><em>operations</em></h1><ol>{['Vehicle acquisition', 'Dismantling', 'Parts inventory', 'Counter sales'].map((stage,i) => <li key={stage}><span>0{i+1}</span>{stage}</li>)}</ol></div><span className="login-credit">AutoHub by PitchCode Labs · Built with Shadowroot</span></section><section className="login-panel"><div className="login-form"><span className="pill"><span className="live-dot"/>LOCAL DEMO WORKSPACE</span><h2>Welcome to AutoHub</h2><p>Sign in to your operating workspace.</p><form onSubmit={login}><label>Email address<input name="email" type="email" required defaultValue="owner@autohub.local" autoComplete="username"/></label><label>Password<input name="password" type="password" required defaultValue="DemoOnly-2026!" autoComplete="current-password"/></label>{error && <div role="alert" className="error">{error}</div>}<button className="primary full" disabled={busy}>{busy ? 'Signing in…' : 'Open workspace'}<ArrowRight size={18}/></button></form><div className="demo-note"><CircleHelp size={18}/><div><strong>Sample records, ready to explore</strong><p>This local development workspace uses synthetic data. Demo password: <code>DemoOnly-2026!</code></p></div></div></div></section></div>;

  return <div className="app-shell">
    <aside className="sidebar"><div className="brand"><div className="brand-mark"><CarFront size={23}/></div><span>AutoHub<span className="brand-dot">.</span></span></div><div className="workspace"><div className="workspace-avatar">{auth.user?.tenant === 'second-demo' ? 'PB' : 'FY'}</div><div><strong>{auth.user?.tenant === 'second-demo' ? 'Partner business' : 'Founding yard'}</strong><span>Demo workspace</span></div><ChevronRight size={15}/></div><span className="nav-label">WORKSPACE</span><nav aria-label="Workspace navigation">{[{ id: 'overview', name: 'Overview', icon: LayoutDashboard }, { id: 'vehicles', name: 'Vehicle register', icon: CarFront }, { id: 'dismantling', name: 'Dismantling', icon: Wrench }, { id: 'parts', name: 'Parts inventory', icon: PackageOpen }, { id: 'sales', name: 'Counter sales', icon: Coins }, ...(canManage || auth.user?.role === 'PartsClerk' ? [{ id: 'branches', name: 'Branches', icon: PackageOpen }] : []), ...(canManage || ['Sales','Finance'].includes(auth.user?.role ?? '') ? [{ id: 'dealership', name: 'Dealership', icon: CarFront }] : []), ...(canManage || ['Finance','Technician'].includes(auth.user?.role ?? '') ? [{ id: 'workshop', name: 'Workshop', icon: Wrench }] : []), { id: 'activity', name: 'Activity', icon: Activity }].map(item => <button key={item.id} aria-label={item.name} aria-current={page === item.id ? "page" : undefined} className={`nav-item ${page === item.id ? 'active' : ''}`} onClick={() => navigate(item.id)}><item.icon size={19}/><span>{item.name}</span>{item.id === 'vehicles' && <span className="nav-count">{vehicles.length}</span>}</button>)}</nav><button className="nav-item help" onClick={() => openModal('help')}><CircleHelp size={18}/>Workspace guide</button><div className="profile"><div className="person-avatar">{auth.user?.name.split(' ').map(s => s[0]).slice(0, 2).join('')}</div><div><strong>{auth.user?.name}</strong><span>{auth.user?.role}</span></div><button className="logout" aria-label="Sign out" onClick={logout} disabled={busy}><LogOut size={17}/></button></div></aside>
    <div className="main-shell"><header className="topbar"><div className="breadcrumbs">Workspace <ChevronRight size={14}/><strong>{label(page === 'overview' ? 'Overview' : page === 'activity' ? 'Activity' : moduleLabels[page] ?? 'Vehicle register')}</strong></div><div className="topbar-right"><button className="mobile-logout icon-button" aria-label="Sign out" onClick={logout}><LogOut size={18}/></button><span className="pill"><span className="live-dot"/>DEMO DATA</span><span className="today">{day}</span><button className="icon-button" aria-label="Workspace guide" onClick={() => openModal('help')}><CircleHelp size={19}/></button></div></header>
    <main><div className="page-heading"><div><span className="eyebrow">{department}</span><h1>{chosen ? `${chosen.make} ${chosen.model}` : page === 'overview' ? 'Operations overview' : page === 'activity' ? 'Vehicle activity' : moduleLabels[page] ?? 'Vehicle register'}</h1>{chosen && <p>{chosen.year} · {chosen.chassis}</p>}</div>{canManage && !modulePage && page !== 'workshop' && page !== 'dealership' && page !== 'branches' && <button className="primary" onClick={() => openModal('vehicle')}><Plus size={18}/>Add vehicle</button>}</div>
    {error && <div className="error" role="alert">{error}<button onClick={() => setError('')} aria-label="Dismiss error"><X size={16}/></button></div>}
    {notice && <div className="toast" role="status"><CheckCircle2 size={18}/>{notice}</div>}
    {chosen && detail ? <><button className="back-link" onClick={() => setDetail(null)}>← Back to vehicle register</button><div className="detail-layout"><section className="card"><div className="card-heading"><h2>Vehicle overview</h2><Status status={chosen.status}/></div><div className="vehicle-hero"><div className="car-tile"><CarFront size={50} strokeWidth={1.2}/></div><div><span className="eyebrow">{chosen.year} {chosen.make.toUpperCase()}</span><h2>{chosen.model}</h2><p className="mono">{chosen.chassis}</p></div></div><dl className="facts"><div><dt>Source</dt><dd>{chosen.supplier}</dd></div><div><dt>Acquisition date</dt><dd>{date(chosen.acquisitionDate)}</dd></div><div><dt>Route</dt><dd>{label(chosen.route)}</dd></div><div><dt>Last confirmed branch</dt><dd>{chosen.branchCode}</dd></div><div><dt>Registration</dt><dd>{chosen.registration || 'Not recorded'}</dd></div></dl><div className="detail-actions">{canManage && ['PendingConfirmation', 'Acquired', 'UnderAssessment'].includes(chosen.status) && <button className="secondary" onClick={() => openModal('route')}>Choose route<ArrowRight size={16}/></button>}{canManage && detail.nextStatuses.length > 0 && <button className="secondary" onClick={() => openModal('status')}>Update status<ArrowRight size={16}/></button>}</div><div className="timeline"><h3>Vehicle timeline</h3>{detail.history.map(h => <div className="timeline-event" key={h.id}><span className="timeline-dot"><Check size={12}/></span><div><strong>{label(h.to)}</strong><p>{h.note}</p><small>{date(h.createdAt)} · {h.createdBy}</small></div></div>)}</div></section><section className="card ledger"><div className="card-heading"><div><h2>Vehicle ledger</h2><p>Recorded costs for this vehicle</p></div>{canManage && !['Sold', 'Closed', 'Cancelled', 'Dismantled'].includes(chosen.status) && <button className="secondary" onClick={() => openModal('cost')}><Plus size={16}/>Add cost</button>}</div><div className="ledger-total"><span>Total recorded cost</span><strong>{money(chosen.totalCost)}</strong><small>Acquisition {money(chosen.acquisitionCost)} + additional costs {money(chosen.additionalCost)}</small></div><div className="ledger-row"><span className="ledger-icon"><CarFront size={17}/></span><div><strong>Vehicle acquisition</strong><small>{date(chosen.acquisitionDate)} · {chosen.supplier}</small></div><b>{money(chosen.acquisitionCost)}</b></div>{detail.costs.map(cost => <div className="ledger-row" key={cost.id}><span className="ledger-icon"><ArrowDownLeft size={17}/></span><div><strong>{cost.category}</strong><p>{cost.note}</p><small>{date(cost.date)} · {cost.createdBy}</small></div><b>{money(cost.amount)}</b></div>)}<p className="ledger-footnote">Recorded cost is separate from cash paid. Recovered-part sales and remaining stock are reconciled below.</p><VehicleOutcome vehicleId={chosen.id}/></section></div></> : page === 'branches' ? <BranchWorkspace manager={canManage} onChange={refresh}/> : page === 'dealership' ? <DealershipWorkspace role={auth.user?.role ?? ''} refreshStock={refresh} openVehicle={openVehicle}/> : page === 'workshop' ? <Workshop onStockChange={refresh} role={auth.user?.role ?? ''}/> : page === 'activity' ? <ActivityPage vehicles={vehicles}/> : modulePage ? <InventoryWorkspace page={page} role={auth.user?.role ?? ''} vehicles={vehicles} onChange={refresh} openVehicle={openVehicle}/> : <>
    {page === 'overview' && <OperationsOverview vehicles={vehicles} stock={stockSummary} view={navigate} filterVehicles={status => { navigate('vehicles'); setStatusFilter(status); }}/>}
    <section className="card register"><div className="card-heading"><div><h2>{page === 'overview' ? 'Recent vehicles' : 'Your vehicle inventory'}<span className="count-badge">{filtered.length}</span></h2></div><button className="secondary" onClick={exportVehicles}><ArrowDownLeft size={16}/>Export CSV</button></div><div className="table-toolbar"><div className="search"><Search size={17}/><input aria-label="Search vehicles" placeholder="Search make, model, chassis or supplier…" value={query} onChange={e => setQuery(e.target.value)}/></div><label className="filter"><SlidersHorizontal size={16}/><select aria-label="Filter by status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}><option>All statuses</option>{statuses.map(s => <option key={s} value={s}>{label(s)}</option>)}</select></label></div><div className="table-scroll"><table><thead><tr><th>Vehicle</th><th>Chassis / reference</th><th>Status</th><th>Acquisition date</th><th className="numeric">Recorded cost</th><th><span className="sr-only">Open record</span></th></tr></thead><tbody>{visibleVehicles.map(v => <tr key={v.id}><td><button className="vehicle-link" onClick={() => openVehicle(v.id)} disabled={busy}><span className="mini-car"><CarFront size={22} strokeWidth={1.3}/></span><span><strong>{v.make} {v.model}</strong><small>{v.year} · {label(v.route)}</small></span></button></td><td className="mono">{v.chassis}</td><td><Status status={v.status}/></td><td>{date(v.acquisitionDate)}</td><td className="numeric table-money">{money(v.totalCost)}</td><td><button className="icon-button" aria-label={`Open ${v.make} ${v.model}`} onClick={() => openVehicle(v.id)} disabled={busy}><ChevronRight size={17}/></button></td></tr>)}</tbody></table>{visibleVehicles.length === 0 && <div className="empty"><Search size={28}/><h3>{vehicles.length ? 'No matching vehicles' : 'Your register starts here'}</h3><p>{vehicles.length ? 'Try another search or status filter.' : 'Add your first vehicle to start tracking its journey.'}</p>{vehicles.length > 0 && <button className="text-button" onClick={() => { setQuery(''); setStatusFilter('All statuses'); }}>Clear filters</button>}</div>}</div><div className="table-footer"><span>Showing {visibleVehicles.length} of {filtered.length} vehicles</span>{page === 'overview' && <button className="text-button" onClick={() => navigate('vehicles')}>View all vehicles<ArrowRight size={15}/></button>}</div></section></>}
    </main></div>
    {modal && <Modal title={modal === 'vehicle' ? 'Add a vehicle' : modal === 'cost' ? 'Record a vehicle cost' : modal === 'route' ? 'Choose a processing route' : modal === 'status' ? 'Move to the next stage' : 'Your workspace guide'} onClose={() => setModal(null)}>{modal === 'help' ? <div className="guide"><p>Start in the vehicle register. Open a record to inspect its costs and history.</p><ol><li><strong>Add a vehicle.</strong> Record its source, acquisition cost, chassis and intended route.</li><li><strong>Confirm acquisition.</strong> Move the record forward with a note when payment and collection are confirmed.</li><li><strong>Record costs.</strong> Keep transport, paperwork, storage and repair costs with the vehicle.</li><li><strong>Review its ledger.</strong> See the acquisition and additional costs together.</li></ol><p>Owners and managers can change records. The legacy demo clerk can view records. Inventory clerks can record draft parts and sell available stock; sales agents can record sales and payments. Owners approve allocation, write-offs and full returns. Attachments and full accounting follow later.</p><div className="demo-note"><CircleHelp size={18}/><div>This is a local demonstration using synthetic records. It is not a production trading system.</div></div><button className="primary" onClick={() => setModal(null)}>Got it<Check size={16}/></button></div> : <form onSubmit={save}><div className="form-grid">{modal === 'vehicle' ? <><label>Make<input name="make" required maxLength={60} placeholder="e.g. Toyota" autoFocus/></label><label>Model<input name="model" required maxLength={60} placeholder="e.g. Corolla"/></label><label>Year<input name="year" type="number" min={1960} max={new Date().getFullYear() + 1} required placeholder="2015"/></label><label>Chassis / VIN reference<input name="chassis" required minLength={6} maxLength={40} placeholder="Unique chassis reference"/></label><label>Registration <span className="optional">optional</span><input name="registration" maxLength={40} placeholder="Registration number"/></label><label>Supplier / source<input name="supplier" required maxLength={120} placeholder="Supplier name"/></label><label>Acquisition cost (ZMW)<input name="acquisitionCost" type="number" min="0.01" max="999999999.99" step="0.01" required placeholder="0.00"/></label><label>Acquisition / agreement date<input name="acquisitionDate" type="date" required min="2000-01-01" max={localToday()} defaultValue={localToday()}/></label><label className="span-2">Intended route<select name="route" defaultValue="Undecided">{['Undecided', 'Dismantle', 'RepairAndResell', 'ResellAsIs'].map(s => <option key={s} value={s}>{label(s)}</option>)}</select></label><p className="form-hint span-2">New records start as Pending confirmation. The cost is a recorded commitment until acquisition is confirmed.</p></> : modal === 'cost' ? <><label>Cost category<select name="category">{['Transport', 'Paperwork', 'Storage', 'Repair', 'Dismantling', 'Other'].map(s => <option key={s}>{s}</option>)}</select></label><label>Amount (ZMW)<input name="amount" type="number" min="0.01" max="999999999.99" step="0.01" required autoFocus/></label><label className="span-2">Cost date<input name="date" type="date" min={chosen?.acquisitionDate} max={localToday()} required defaultValue={localToday()}/></label><label className="span-2">Source / explanation<textarea name="note" minLength={3} maxLength={500} required placeholder="Describe the cost and its reference"/></label></> : <><label className="span-2">{modal === 'route' ? 'Processing route' : 'Next status'}<select name={modal === 'route' ? 'route' : 'status'} defaultValue={modal === 'route' ? chosen?.route : undefined}>{(modal === 'route' ? ['Undecided', 'Dismantle', 'RepairAndResell', 'ResellAsIs'] : detail?.nextStatuses ?? []).map(s => <option key={s} value={s}>{label(s)}</option>)}</select></label><label className="span-2">Reason / confirmation<textarea name="note" minLength={3} maxLength={500} required placeholder="Explain what has been confirmed or completed" autoFocus/></label></>}</div>{formError && <div className="error" role="alert">{formError}</div>}<div className="dialog-actions"><button type="button" className="secondary" onClick={() => setModal(null)} disabled={busy}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Saving…' : modal === 'vehicle' ? 'Create vehicle record' : modal === 'cost' ? 'Record cost' : modal === 'route' ? 'Save route' : 'Update status'}<Check size={16}/></button></div></form>}</Modal>}
  </div>;
}

function Status({ status }: { status: string }) { return <span className={`status status-${status}`}><span/>{label(status)}</span>; }
function ActivityPage({ vehicles }: { vehicles: Vehicle[] }) {
  const [records, setRecords] = useState<{ name: string; event: Detail['history'][number] }[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => { let cancelled = false; Promise.all(vehicles.map(v => request<Detail>(`/vehicles/${v.id}`).then(d => d.history.map(event => ({ name: `${v.make} ${v.model}`, event }))))).then(rows => { if (!cancelled) setRecords(rows.flat().sort((a, b) => b.event.createdAt.localeCompare(a.event.createdAt))); }).catch(e => { if (!cancelled) setError(e.message); }).finally(() => { if (!cancelled) setLoading(false); }); return () => { cancelled = true; }; }, [vehicles]);
  return <section className="card activity-card"><div className="card-heading"><h2>Vehicle status history</h2><span className="subtle">{records.length} recorded events</span></div>{loading ? <p>Loading activity…</p> : error ? <div className="error" role="alert">{error}</div> : records.length ? records.map(({ name, event }) => <div className="activity-row" key={event.id}><span className="ledger-icon"><Activity size={18}/></span><div><strong>{name} <span className="subtle">moved to</span> {label(event.to)}</strong><p>{event.note}</p><small>{event.createdBy} · {date(event.createdAt)}</small></div><Status status={event.to}/></div>) : <div className="empty"><Activity size={28}/><h3>No activity yet</h3><p>Vehicle status changes will appear here.</p></div>}</section>;
}

createRoot(document.getElementById('root')!).render(<App/>);

