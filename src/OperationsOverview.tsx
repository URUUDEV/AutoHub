import { ArrowUpRight, CarFront, Coins, PackageOpen, Wallet } from 'lucide-react';
import { label, money, type Vehicle } from './api';
import type { InventorySummary } from './inventory';

type Props = {
  vehicles: Vehicle[];
  stock: InventorySummary | null;
  view: (page: string) => void;
  filterVehicles: (status: string) => void;
};

export function OperationsOverview({ vehicles, stock, view, filterVehicles }: Props) {
  const statuses = [...new Set(vehicles.map(v => v.status))];
  const counts = statuses.map(status => ({ status, count: vehicles.filter(v => v.status === status).length }));
  const amount = (value: number | undefined) => value === undefined ? '—' : money(value);
  const metrics = [
    { name: 'Registered vehicles', value: vehicles.length.toString(), icon: CarFront, page: 'vehicles' },
    { name: 'Available parts', value: stock?.availableParts.toString() ?? '—', icon: PackageOpen, page: 'parts' },
    { name: 'Counter sales revenue', value: amount(stock?.revenue), icon: Coins, page: 'sales' },
    { name: 'Counter sales balances', value: amount(stock?.receivables), icon: Wallet, page: 'sales' }
  ];
  return <div className="operations-overview">
    <div className="metrics">{metrics.map(item => <button className="metric metric-action" key={item.name} onClick={() => view(item.page)}>
      <div><item.icon size={18}/><ArrowUpRight size={14}/></div><strong>{item.value}</strong><span>{item.name}</span>
    </button>)}</div>
    <div className="operations-panels">
      <section className="card distribution"><div className="card-heading"><h2>Vehicle pipeline</h2><span className="subtle">By current status</span></div>
        {counts.length ? <><div className="distribution-bar" aria-hidden="true">{counts.map(({status, count}, i) => <i key={status} className={'tone-' + i % 6} style={{flex: count}}/>)}</div>
          <div className="distribution-list">{counts.map(({status, count}, i) => <button key={status} onClick={() => filterVehicles(status)}><i className={'tone-' + i % 6}/>{label(status)}<b>{count}</b><ArrowUpRight size={13}/></button>)}</div></> : <p className="panel-empty">Registered vehicles will appear here by status.</p>}
      </section>
      <section className="stock-panel"><PackageOpen size={22}/><h2>Stock at recorded cost</h2><strong>{amount(stock?.totalStockCost)}</strong>
        <dl><div><dt>Vehicles</dt><dd>{amount(stock?.vehicleStockCost)}</dd></div><div><dt>Recovered parts</dt><dd>{amount(stock?.partStockCost)}</dd></div></dl>
      </section>
    </div>
  </div>;
}
