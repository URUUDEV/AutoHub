import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scratch = path.resolve(root, '../../work/api-tests');
await mkdir(scratch, { recursive: true });
const dataDir = await mkdtemp(path.join(scratch, 'run-'));
const dotnet = process.env.DOTNET_PATH || 'dotnet';
const port = 5089;
const base = `http://127.0.0.1:${port}`;
let output = '';
let server;
function startServer() {
  server = spawn(dotnet, [path.join(root, 'server/bin/Debug/net10.0/AutoHub.Api.dll'), '--urls', base], {
    cwd: path.join(root, 'server'), env: { ...process.env, ASPNETCORE_ENVIRONMENT: 'Development', AUTOHUB_DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'pipe']
  });
  server.stdout.on('data', b => { output += b; });
  server.stderr.on('data', b => { output += b; });
  return server;
}
async function ready() {
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(output);
    try { if ((await fetch(`${base}/api/session`)).ok) return; } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`API did not start: ${output}`);
}
async function stop() {
  if (!server || server.exitCode !== null) return;
  await new Promise(resolve => { server.once('exit', resolve); server.kill(); });
}
class Client {
  cookies = new Map(); token = '';
  async call(route, body, token = this.token) {
    const r = await fetch(`${base}/api${route}`, { method: body === undefined ? 'GET' : 'POST',
      headers: { Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '), 'Content-Type': 'application/json', ...(body === undefined ? {} : { 'X-CSRF-TOKEN': token }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: 'manual' });
    for (const cookie of r.headers.getSetCookie()) { const first = cookie.split(';')[0]; const i = first.indexOf('='); this.cookies.set(first.slice(0, i), first.slice(i + 1)); }
    const data = r.status === 204 ? null : await r.json().catch(() => null);
    if (route === '/session' && data?.csrfToken) this.token = data.csrfToken;
    return { status: r.status, data };
  }
  async login(email) {
    await this.call('/session');
    const result = await this.call('/login', { email, password: 'DemoOnly-2026!' });
    assert.equal(result.status, 200);
    await this.call('/session');
  }
}

test('AutoHub foundation: financial integrity, permissions, isolation and persistence', async t => {
  startServer();
  try {
    await ready();
    const owner = new Client(); const partner = new Client(); const clerk = new Client();
    const today = new Date(); const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const input = { make: 'Test Nissan', model: 'Dualis', year: 2012, chassis: 'TEST-DUALIS-001', registration: '', supplier: 'Test source', route: 'Dismantle', acquisitionDate: date, acquisitionCost: 27000 };
    let vehicle;
    await t.test('anonymous records are inaccessible', async () => { assert.equal((await owner.call('/vehicles')).status, 401); });
    await t.test('login rejects bad credentials', async () => { await owner.call('/session'); assert.equal((await owner.call('/login', { email: 'owner@autohub.local', password: 'incorrect' })).status, 401); });
    await owner.login('owner@autohub.local'); await partner.login('partner@autohub.local'); await clerk.login('clerk@autohub.local');
    await t.test('writes require a valid antiforgery token', async () => { assert.equal((await owner.call('/vehicles', input, '')).status, 400); });
    await t.test('clerk can read but cannot create or record costs', async () => { assert.equal((await clerk.call('/vehicles')).status, 200); assert.equal((await clerk.call('/vehicles', input)).status, 403); });
    await t.test('money rejects zero, negative and sub-cent inputs', async () => { for (const n of [0, -1, 100.001]) assert.equal((await owner.call('/vehicles', { ...input, acquisitionCost: n })).status, 400); });
    await t.test('create records a pending vehicle with an audited origin', async () => {
      const r = await owner.call('/vehicles', { ...input, tenantId: 'second-demo', createdBy: 'Spoofed actor' }); assert.equal(r.status, 201); vehicle = r.data.vehicle;
      assert.equal(vehicle.status, 'PendingConfirmation'); assert.equal(vehicle.totalCost, 27000); assert.equal(r.data.history[0].createdBy, 'Demo owner');
    });
    await t.test('same-tenant chassis uniqueness normalizes case and whitespace', async () => { assert.equal((await owner.call('/vehicles', { ...input, chassis: ' test-dualis-001 ' })).status, 409); });
    await t.test('cross-tenant reads and updates are denied and identifiers are tenant-scoped', async () => {
      assert.equal((await partner.call(`/vehicles/${vehicle.id}`)).status, 404);
      assert.equal((await partner.call(`/vehicles/${vehicle.id}/costs`, { category: 'Other', amount: 10, date, note: 'Attempt cross tenant', version: 1 })).status, 404);
      assert.equal((await partner.call('/vehicles')).data.some(v => v.id === vehicle.id), false);
      assert.equal((await partner.call('/vehicles', input)).status, 201);
    });
    await t.test('pending commitments remain separate from acquired cost totals', async () => {
      const before = (await owner.call('/summary')).data;
      const r = await owner.call(`/vehicles/${vehicle.id}/status`, { status: 'Acquired', note: 'Collection and payment confirmed', version: vehicle.version }); assert.equal(r.status, 200); vehicle = r.data.vehicle;
      const after = (await owner.call('/summary')).data;
      assert.equal(after.recordedOwnedCost - before.recordedOwnedCost, 27000); assert.equal(before.pendingCommitments - after.pendingCommitments, 27000);
    });
    await t.test('transport produces the expected K28,000 vehicle ledger', async () => {
      const r = await owner.call(`/vehicles/${vehicle.id}/costs`, { category: 'Transport', amount: 1000, date, note: 'Verified transport reference', version: vehicle.version }); assert.equal(r.status, 200); vehicle = r.data.vehicle;
      assert.equal(vehicle.totalCost, 28000); assert.equal(vehicle.additionalCost, 1000); assert.equal(r.data.costs[0].createdBy, 'Demo owner');
    });
    await t.test('stale versions cannot duplicate cost entries', async () => { assert.equal((await owner.call(`/vehicles/${vehicle.id}/costs`, { category: 'Transport', amount: 1000, date, note: 'Duplicate attempt', version: vehicle.version - 1 })).status, 409); });
    await t.test('unauthorised role cannot post a cost', async () => { assert.equal((await clerk.call(`/vehicles/${vehicle.id}/costs`, { category: 'Other', amount: 1, date, note: 'Clerk attempt', version: vehicle.version })).status, 403); });
    await t.test('illegal lifecycle and route transitions are rejected', async () => {
      assert.equal((await owner.call(`/vehicles/${vehicle.id}/status`, { status: 'Sold', note: 'Attempt skipped stages', version: vehicle.version })).status, 400);
      const assessed = await owner.call(`/vehicles/${vehicle.id}/status`, { status: 'UnderAssessment', note: 'Assessment started', version: vehicle.version }); assert.equal(assessed.status, 200); vehicle = assessed.data.vehicle;
      assert.equal((await owner.call(`/vehicles/${vehicle.id}/status`, { status: 'InRepair', note: 'Wrong route attempt', version: vehicle.version })).status, 400);
    });
    await t.test('concurrent costs cannot overwrite each other', async () => {
      const results = await Promise.all([owner.call(`/vehicles/${vehicle.id}/costs`, { category: 'Other', amount: 10.25, date, note: 'Concurrent A', version: vehicle.version }), owner.call(`/vehicles/${vehicle.id}/costs`, { category: 'Other', amount: 20.75, date, note: 'Concurrent B', version: vehicle.version })]);
      assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
      vehicle = (await owner.call(`/vehicles/${vehicle.id}`)).data.vehicle;
      assert.ok([28010.25, 28020.75].includes(vehicle.totalCost));
    });
    await t.test('route can be decided during assessment and locks once processing begins', async () => {
      const r = await owner.call(`/vehicles/${vehicle.id}/route`, { route: 'RepairAndResell', note: 'Assessment supports repair', version: vehicle.version });
      assert.equal(r.status, 200); vehicle = r.data.vehicle;
      assert.ok(r.data.nextStatuses.includes('InRepair')); assert.ok(!r.data.nextStatuses.includes('Dismantling'));
      const moved = await owner.call(`/vehicles/${vehicle.id}/status`, { status: 'InRepair', note: 'Repair authorised', version: vehicle.version });
      assert.equal(moved.status, 200); vehicle = moved.data.vehicle;
      assert.equal((await owner.call(`/vehicles/${vehicle.id}/route`, { route: 'Dismantle', note: 'Late route change', version: vehicle.version })).status, 409);
    });
    const stores = new Client(), salesAgent = new Client();
    await stores.login('stores@autohub.local'); await salesAgent.login('sales@autohub.local');
    let donor, job, parts, engineSale, initialSaleInput;
    const baseline = (await owner.call('/inventory-summary')).data;
    await t.test('start dismantling only for an assessed donor and preserve its history', async () => {
      donor = (await owner.call('/vehicles', { ...input, chassis: 'TEST-PARTS-DONOR' })).data.vehicle;
      assert.equal((await owner.call('/dismantling', { vehicleId: donor.id, version: donor.version, note: 'Too early' })).status, 409);
      for (const status of ['Acquired', 'UnderAssessment']) donor = (await owner.call(`/vehicles/${donor.id}/status`, { status, note: 'Confirmed for dismantling', version: donor.version })).data.vehicle;
      donor = (await owner.call(`/vehicles/${donor.id}/costs`, { category: 'Transport', amount: 1000, date, note: 'Donor transport', version: donor.version })).data.vehicle;
      const r = await owner.call('/dismantling', { vehicleId: donor.id, version: donor.version, note: 'Approved parts recovery' }); assert.equal(r.status, 201); job = r.data;
      assert.equal((await owner.call('/dismantling', { vehicleId: donor.id, version: donor.version + 1, note: 'Duplicate dismantling' })).status, 409);
    });
    await t.test('dismantling and stock access respect tenant and role boundaries', async () => {
      assert.equal((await partner.call(`/dismantling/${job.id}`)).status, 404);
      assert.equal((await salesAgent.call(`/dismantling/${job.id}/parts`, { name: 'Engine', category: 'Engine', grade: 'B', location: 'A1', reference: '', estimatedValue: 14000, askingPrice: 14000, version: job.version })).status, 403);
      assert.equal((await stores.call(`/dismantling/${job.id}/finalise`, { version: job.version, note: 'Not authorised' })).status, 403);
      assert.equal((await owner.call(`/dismantling/${job.id}/finalise`, { version: job.version, note: 'No parts yet' })).status, 400);
    });
    await t.test('recover seven individually traced parts and validate draft data', async () => {
      const values = [['Engine', 14000], ['Gearbox', 7000], ['Doors', 6000], ['Headlights', 2500], ['Mirrors', 1500], ['Seats', 4000], ['Other and shell', 5000]];
      const invalid = await stores.call(`/dismantling/${job.id}/parts`, { name: 'Engine', category: 'Engine', grade: 'D', location: 'A1', estimatedValue: 1, askingPrice: 1, version: job.version }); assert.equal(invalid.status, 400);
      for (const [name, value] of values) {
        const r = await stores.call(`/dismantling/${job.id}/parts`, { name, category: 'Recovered', grade: 'B', location: 'A1', reference: 'Test fitment', estimatedValue: value, askingPrice: value, version: job.version }); assert.equal(r.status, 201); job.version = r.data.version;
      }
      job = (await owner.call(`/dismantling/${job.id}`)).data; assert.equal(job.parts.length, 7); assert.ok(job.parts.every(p => p.status === 'Draft'));
    });
    await t.test('draft corrections and removals are audited before stock is released', async () => {
      const extra = await stores.call(`/dismantling/${job.id}/parts`, { name: 'Mistaken extra', category: 'Other', grade: 'C', location: 'Draft', reference: '', estimatedValue: 100, askingPrice: 100, version: job.version }); assert.equal(extra.status, 201); job.version = extra.data.version;
      const removed = await stores.call(`/dismantling/${job.id}/parts/${extra.data.id}/remove`, { version: job.version, note: 'Duplicate recovery entry' }); assert.equal(removed.status, 200); job.version = removed.data.version;
      const part = job.parts.find(p => p.name === 'Engine');
      const edit = await stores.call(`/dismantling/${job.id}/parts/${part.id}/edit`, { name: part.name, category: part.category, grade: 'A', location: 'Engine bay A1', reference: 'Verified engine reference', estimatedValue: 14000, askingPrice: 14000, version: job.version }); assert.equal(edit.status, 200); job.version = edit.data.version;
      job = (await owner.call(`/dismantling/${job.id}`)).data; assert.equal(job.parts.length, 7); assert.equal(job.parts.find(p => p.id === part.id).grade, 'A');
    });
    await t.test('finalisation preserves total stock cost and exactly allocates K28,000', async () => {
      const before = (await owner.call('/inventory-summary')).data;
      const r = await owner.call(`/dismantling/${job.id}/finalise`, { version: job.version, note: 'All recoverable parts and shell recorded' }); assert.equal(r.status, 200); job = r.data; parts = job.parts;
      assert.equal(job.costPool, 28000); assert.equal(job.allocatedTotal, 28000); assert.equal(parts.find(p => p.name === 'Engine').allocatedCost, 9800);
      const after = (await owner.call('/inventory-summary')).data;
      assert.equal(after.totalStockCost, before.totalStockCost); assert.equal(after.partStockCost - before.partStockCost, 28000); assert.equal(before.vehicleStockCost - after.vehicleStockCost, 28000);
      assert.equal((await owner.call(`/vehicles/${donor.id}`)).data.vehicle.status, 'Dismantled');
    });
    await t.test('finalised allocations cannot be silently changed by new costs or recovery', async () => {
      donor = (await owner.call(`/vehicles/${donor.id}`)).data.vehicle;
      assert.equal((await owner.call(`/vehicles/${donor.id}/costs`, { category: 'Dismantling', amount: 100, date, note: 'Late cost', version: donor.version })).status, 409);
      assert.equal((await stores.call(`/dismantling/${job.id}/parts`, { name: 'Extra', category: 'Other', grade: 'B', location: 'A1', estimatedValue: 100, askingPrice: 100, version: job.version })).status, 409);
    });
    const engine = () => parts.find(p => p.name === 'Engine');
    await t.test('sales validate duplicate parts, cross-tenant parts and below-cost approval', async () => {
      const line = { partId: engine().id, price: 13500, version: engine().version };
      const basic = { requestId: randomUUID(), customerName: 'Test buyer', phone: '', lines: [line], paidAmount: 0, method: 'Cash', reference: '', confirmBelowCost: false };
      assert.equal((await owner.call('/sales', { ...basic, lines: [line, line] })).status, 400);
      assert.equal((await partner.call('/sales', basic)).status, 404);
      assert.equal((await salesAgent.call('/sales', { ...basic, lines: [{ ...line, price: 9000 }], confirmBelowCost: true })).status, 400);
      assert.equal((await owner.call('/sales', { ...basic, lines: [{ ...line, price: 9000 }] })).status, 400);
      assert.equal((await clerk.call('/sales', basic)).status, 403);
    });
    await t.test('engine sale separates K3,700 margin, K5,000 cash and K8,500 receivable', async () => {
      initialSaleInput = { requestId: randomUUID(), customerName: 'Test buyer', phone: 'Demo contact', lines: [{ partId: engine().id, price: 13500, version: engine().version }], paidAmount: 5000, method: 'Cash', reference: '', confirmBelowCost: false };
      const r = await salesAgent.call('/sales', initialSaleInput); assert.equal(r.status, 201); engineSale = r.data;
      assert.equal(engineSale.costOfSales, 9800); assert.equal(engineSale.grossMargin, 3700); assert.equal(engineSale.paid, 5000); assert.equal(engineSale.balance, 8500);
      const summary = (await owner.call('/inventory-summary')).data;
      assert.equal(summary.revenue - baseline.revenue, 13500); assert.equal(summary.grossMargin - baseline.grossMargin, 3700); assert.equal(summary.cashReceived - baseline.cashReceived, 5000); assert.equal(summary.receivables - baseline.receivables, 8500);
      const profit = (await owner.call(`/vehicles/${donor.id}/profitability`)).data; assert.equal(profit.grossMargin, 3700); assert.equal(profit.remainingPartCost, 18200);
    });
    await t.test('replaying a sale cannot sell stock or receive payment twice', async () => {
      const r = await salesAgent.call('/sales', initialSaleInput); assert.equal(r.status, 200); assert.equal(r.data.id, engineSale.id); assert.equal(r.data.payments.length, 1);
      assert.equal((await salesAgent.call('/sales', { ...initialSaleInput, paidAmount: 6000 })).status, 409);
      assert.equal((await owner.call(`/parts/${engine().id}`)).data.movements.filter(m => m.kind === 'Sold').length, 1);
    });
    await t.test('part payments are idempotent and never exceed the balance', async () => {
      const payment = { requestId: randomUUID(), amount: 2500, method: 'MobileMoney', reference: 'TEST-MOMO-1', version: engineSale.version };
      const r = await salesAgent.call(`/sales/${engineSale.id}/payments`, payment); assert.equal(r.status, 200); engineSale = r.data; assert.equal(engineSale.balance, 6000);
      const replay = await salesAgent.call(`/sales/${engineSale.id}/payments`, payment); assert.equal(replay.status, 200); assert.equal(replay.data.paid, 7500);
      assert.equal((await salesAgent.call(`/sales/${engineSale.id}/payments`, { ...payment, amount: 2501 })).status, 409);
      assert.equal((await salesAgent.call(`/sales/${engineSale.id}/payments`, { ...payment, requestId: randomUUID(), amount: 6000.01, version: engineSale.version })).status, 400);
      assert.equal((await partner.call(`/sales/${engineSale.id}`)).status, 404);
    });
    await t.test('full return reverses cash and revenue once and restores original-cost stock', async () => {
      const input = { requestId: randomUUID(), version: engineSale.version, note: 'Customer returned the complete sale' };
      const r = await owner.call(`/sales/${engineSale.id}/return`, input); assert.equal(r.status, 200); engineSale = r.data;
      assert.equal(engineSale.status, 'Voided'); assert.equal(engineSale.paid, 0); assert.equal(engineSale.balance, 0);
      assert.equal((await owner.call(`/sales/${engineSale.id}/return`, input)).status, 200);
      const restored = (await owner.call(`/parts/${engine().id}`)).data; assert.equal(restored.part.status, 'Available'); assert.equal(restored.part.allocatedCost, 9800); assert.equal(restored.movements.filter(m => m.kind === 'Returned').length, 1);
      const summary = (await owner.call('/inventory-summary')).data; assert.equal(summary.revenue, baseline.revenue); assert.equal(summary.cashReceived, baseline.cashReceived); assert.equal(summary.receivables, baseline.receivables);
    });
    await t.test('two counters racing for one unique part produce one sale', async () => {
      const part = parts.find(p => p.name === 'Gearbox');
      const make = () => ({ requestId: randomUUID(), customerName: 'Concurrent buyer', phone: '', lines: [{ partId: part.id, price: 7000, version: part.version }], paidAmount: 7000, method: 'Cash', reference: '', confirmBelowCost: false });
      const result = await Promise.all([owner.call('/sales', make()), salesAgent.call('/sales', make())]); assert.deepEqual(result.map(r => r.status).sort(), [201, 409]);
      assert.equal((await owner.call(`/parts/${part.id}`)).data.movements.filter(m => m.kind === 'Sold').length, 1);
    });
    await t.test('write-offs remove inventory at cost and cannot be repeated or sold', async () => {
      const part = parts.find(p => p.name === 'Mirrors');
      const r = await owner.call(`/parts/${part.id}/scrap`, { version: part.version, note: 'Broken during stock count' }); assert.equal(r.status, 200);
      assert.equal((await owner.call(`/parts/${part.id}/scrap`, { version: r.data.version, note: 'Duplicate scrap attempt' })).status, 409);
      assert.equal((await owner.call('/inventory-summary')).data.writeOffCost - baseline.writeOffCost, 1050);
    });
    await t.test('allocation handles fractional cents without losing or inventing cost', async () => {
      let v = (await owner.call('/vehicles', { ...input, chassis: 'TEST-ROUNDING-DONOR', acquisitionCost: 100.01 })).data.vehicle;
      for (const status of ['Acquired', 'UnderAssessment']) v = (await owner.call(`/vehicles/${v.id}/status`, { status, note: 'Confirmed rounding scenario', version: v.version })).data.vehicle;
      let j = (await owner.call('/dismantling', { vehicleId: v.id, version: v.version, note: 'Rounding allocation scenario' })).data;
      for (const name of ['One', 'Two', 'Three']) { const r = await stores.call(`/dismantling/${j.id}/parts`, { name, category: 'Other', grade: 'B', location: 'R1', estimatedValue: 1, askingPrice: 40, version: j.version }); assert.equal(r.status, 201); j.version = r.data.version; }
      const final = await owner.call(`/dismantling/${j.id}/finalise`, { version: j.version, note: 'Three equal estimated values' }); assert.equal(final.status, 200);
      assert.equal(final.data.allocatedTotal, 100.01); assert.deepEqual(final.data.parts.map(p => p.allocatedCost).sort(), [33.33, 33.34, 33.34]);
    });
    const tech = new Client();
    await tech.login('tech@autohub.local');
    const bookingId = randomUUID();
    const jobPath = '/workshop/' + bookingId;
    const jobRecord = async () => (await tech.call(jobPath)).data.job;
    const donorStock = (await owner.call('/parts')).data.filter(p => p.chassis === 'DEMO-PARTS-DONOR-005' && p.status === 'Available');
    const [firstPart, secondPart, outsideScope] = donorStock;
    const booking = { id: bookingId, bookingDate: date, bookingTime: '09:30:00', customer: 'Workshop customer', vehicle: 'Customer Nissan', registration: 'TEST WS', concern: 'Inspect requested work' };
    const inspection = { findings: 'Parts require replacement', work: 'Fit the listed parts', estimate: 19000, partIds: [firstPart.id, secondPart.id] };
    const decision = { name: 'Customer representative', method: 'Written', reference: 'Customer confirmation WS-101', decision: 'Approved' };
    await t.test('technician booking retries preserve one customer vehicle booking outside owned stock', async () => {
      const original = (await owner.call('/vehicles')).data.length;
      assert.equal((await tech.call('/workshop', booking)).status, 201);
      assert.equal((await tech.call('/workshop', booking)).status, 200);
      assert.equal((await tech.call('/workshop', {...booking,customer:'Different customer'})).status, 409);
      assert.equal((await tech.call('/workshop')).data.length, 1);
      assert.equal((await owner.call('/vehicles')).data.length, original);
      assert.equal((await partner.call(jobPath)).status, 404);
      assert.equal((await partner.call('/workshop')).data.length, 0);
      assert.equal((await clerk.call('/workshop')).status, 403);
      assert.equal((await salesAgent.call(jobPath + '/approval', decision)).status, 403);
    });
    await t.test('inspection revisions invalidate decisions and preserve history', async () => {
      assert.equal((await tech.call(jobPath + '/inspection', {...inspection, version:1,partIds:[randomUUID()]})).status,409);
      assert.equal((await tech.call(jobPath + '/inspection', {...inspection,version:1})).status,204);
      assert.equal((await tech.call(jobPath + '/issue',{version:2,partId:firstPart.id,partVersion:firstPart.version})).status,409);
      assert.equal((await tech.call(jobPath + '/approval', {...decision,version:2,reference:''})).status,400);
      assert.equal((await tech.call(jobPath + '/approval', {...decision,version:2,decision:'Declined'})).status,204);
      assert.equal((await tech.call(jobPath + '/issue',{version:3,partId:firstPart.id,partVersion:firstPart.version})).status,409);
      assert.equal((await tech.call(jobPath + '/inspection',{...inspection,version:3})).status,204);
      assert.equal((await tech.call(jobPath + '/approval',{...decision,version:4})).status,204);
      assert.equal((await tech.call(jobPath + '/inspection',{...inspection,version:5,estimate:18000})).status,204);
      assert.equal((await tech.call(jobPath + '/issue',{version:6,partId:firstPart.id,partVersion:firstPart.version})).status,409);
      assert.equal((await tech.call(jobPath + '/approval',{...decision,version:6})).status,204);
      assert.equal((await tech.call(jobPath + '/issue',{version:7,partId:outsideScope.id,partVersion:outsideScope.version})).status,409);
    });
    await t.test('approved stock transfers once at donor cost without revenue or cash', async () => {
      const before = (await owner.call('/inventory-summary')).data;
      const issue = {version:7,partId:firstPart.id,partVersion:firstPart.version};
      assert.equal((await tech.call(jobPath + '/issue',issue)).status,204);
      assert.equal((await tech.call(jobPath + '/issue',issue)).status,409);
      const after = (await owner.call('/inventory-summary')).data;
      assert.equal(before.availableParts-after.availableParts,1);
      assert.equal(before.partStockCost-after.partStockCost,firstPart.allocatedCost);
      for (const field of ['revenue','costOfSales','receivables','cashReceived']) assert.equal(after[field],before[field]);
      const line = (await jobRecord()).parts.find(p=>p.partId===firstPart.id);
      assert.ok(line.issuedAt); assert.equal(line.issueCost,firstPart.allocatedCost);
      const stockRecord = (await owner.call('/parts/'+firstPart.id)).data;
      assert.equal(stockRecord.part.status,'Issued');
      assert.equal(stockRecord.movements.filter(m=>m.kind==='Workshop issue').length,1);
      assert.equal((await owner.call('/vehicles/'+firstPart.vehicleId+'/profitability')).data.workshopIssueCost,firstPart.allocatedCost);
    });
    await t.test('workshop and counter racing for one part produce only one stock exit', async () => {
      const result = await Promise.all([
        tech.call(jobPath+'/issue',{version:8,partId:secondPart.id,partVersion:secondPart.version}),
        owner.call('/sales',{requestId:randomUUID(),customerName:'Counter buyer',lines:[{partId:secondPart.id,version:secondPart.version,price:secondPart.askingPrice}],paidAmount:0,method:'Cash'})
      ]);
      assert.deepEqual(result.map(r=>r.status).sort(),result[0].status===204 ? [204,409] : [201,409]);
      assert.equal((await owner.call('/parts/'+secondPart.id)).data.movements.filter(m=>m.quantityDelta===-1).length,1);
      const version=(await jobRecord()).version;
      assert.equal((await tech.call(jobPath+'/complete',{version,note:'Work complete; only issued items used.'})).status,204);
      assert.equal((await tech.call(jobPath+'/inspection',{...inspection,version:version+1})).status,409);
    });

    await t.test('data and stock movements survive an API restart', async () => { await stop(); startServer(); await ready(); await owner.login('owner@autohub.local'); const r = await owner.call(`/vehicles/${vehicle.id}`); assert.equal(r.status, 200); assert.equal(r.data.vehicle.totalCost, vehicle.totalCost); assert.equal((await owner.call(`/sales/${engineSale.id}`)).data.status, 'Voided'); assert.equal((await owner.call(`/parts/${engine().id}`)).data.movements.filter(m => m.kind === 'Returned').length, 1); });
    await t.test('completed workshop history survives restart', async () => {
      const record = (await owner.call(jobPath)).data;
      assert.equal(record.job.status, 'Completed');
      assert.ok(record.history.some(e => e.action === 'Declined'));
      assert.ok(record.history.some(e => e.action === 'Part issued' && e.actor === 'Demo technician'));
    });
    const finance = new Client();
    await finance.login('finance@autohub.local');
    const invoiceInput = { total: 1200.75, description: 'Completed repairs and fitted parts', version: (await jobRecord()).version };
    const financeDetail = async () => (await finance.call(jobPath)).data;
    await t.test('only finance roles invoice completed jobs and tenant boundaries apply', async () => {
      assert.equal((await tech.call(jobPath+'/invoice',invoiceInput)).status,403);
      assert.equal((await partner.call(jobPath+'/invoice',invoiceInput)).status,404);
      assert.equal((await finance.call(jobPath+'/complete',{version:invoiceInput.version,note:'Repeat'})).status,403);
      assert.equal((await finance.call(jobPath+'/invoice',{...invoiceInput,total:19000.01})).status,400);
      assert.equal((await finance.call(jobPath+'/invoice',{...invoiceInput,total:1.001})).status,400);
      const result=await Promise.all([finance.call(jobPath+'/invoice',invoiceInput), owner.call(jobPath+'/invoice',invoiceInput)]);
      assert.deepEqual(result.map(r=>r.status).sort(),[200,409]);
      const invoice=(await financeDetail()).invoice;
      assert.match(invoice.number,/^WS-/); assert.equal(invoice.customer,booking.customer);
      assert.equal(invoice.balance,invoiceInput.total); assert.equal(invoice.paid,0);
      assert.equal((await tech.call(jobPath+'/inspection',{...inspection,version:(await jobRecord()).version})).status,409);
    });
    await t.test('part payments preserve cents and a retry cannot duplicate or redirect a receipt', async () => {
      const version=(await jobRecord()).version;
      const payment={version,requestId:randomUUID(),amount:200.25,method:'MobileMoney',reference:'PAY-101'};
      assert.equal((await finance.call(jobPath+'/payments',{...payment,reference:''})).status,400);
      assert.equal((await tech.call(jobPath+'/payments',payment)).status,403);
      assert.equal((await finance.call(jobPath+'/collection',{version,recipient:'Customer'})).status,403);
      assert.equal((await tech.call(jobPath+'/collection',{version,recipient:'Customer'})).status,409);
      assert.equal((await finance.call(jobPath+'/payments',payment)).status,200);
      assert.equal((await finance.call(jobPath+'/payments',payment)).status,200);
      assert.equal((await finance.call(jobPath+'/payments',{...payment,amount:5})).status,409);
      const {invoice,job}=await financeDetail();
      assert.equal(invoice.payments.length,1); assert.equal(invoice.paid,200.25); assert.equal(invoice.balance,1000.50);
      assert.equal((await tech.call(jobPath+'/collection',{version:job.version,recipient:'Customer'})).status,409);
      assert.equal((await finance.call(jobPath+'/payments',{...payment,requestId:randomUUID(),amount:1000.51,version:job.version})).status,400);
    });
    await t.test('concurrent final payments settle once and handover is attributed exactly once', async () => {
      const payment={version:(await jobRecord()).version,amount:1000.5,method:'Cash'};
      const result=await Promise.all([finance.call(jobPath+'/payments',{...payment,requestId:randomUUID()}),owner.call(jobPath+'/payments',{...payment,requestId:randomUUID()})]);
      assert.equal(result.filter(r=>r.status===200).length,1);
      assert.ok(result.every(r=>[200,409].includes(r.status)));
      const row=(await finance.call('/workshop')).data.find(r=>r.id===bookingId);
      assert.equal(row.stage,'Ready for collection'); assert.equal(row.balance,0);
      const version=(await jobRecord()).version;
      assert.equal((await tech.call(jobPath+'/collection',{version,recipient:' '})).status,400);
      assert.equal((await tech.call(jobPath+'/collection',{version,recipient:'Workshop customer'})).status,200);
      assert.equal((await tech.call(jobPath+'/collection',{version,recipient:'Workshop customer'})).status,409);
      const {job,invoice,history}=await financeDetail();
      assert.equal(job.status,'Collected'); assert.equal(invoice.releasedBy,'Demo technician');
      assert.equal(invoice.collectedBy,'Workshop customer'); assert.ok(invoice.collectedAt);
      assert.equal(history.filter(e=>e.action==='Vehicle collected').length,1);
      assert.equal(invoice.payments.length,2); assert.equal(invoice.total,invoice.paid);
    });
    await t.test('zero-charge work requires an invoice before collection and no payment', async () => {
      const id=randomUUID(), route='/workshop/'+id;
      await tech.call('/workshop',{...booking,id});
      assert.equal((await finance.call(route+'/invoice',{...invoiceInput,total:0,version:1})).status,409);
      await tech.call(route+'/inspection',{...inspection,estimate:0,partIds:[],version:1});
      await tech.call(route+'/approval',{...decision,version:2});
      await tech.call(route+'/complete',{version:3,note:'Warranty work complete'});
      assert.equal((await tech.call(route+'/collection',{version:4,recipient:'Recipient'})).status,409);
      const invoice=await finance.call(route+'/invoice',{...invoiceInput,total:0,version:4});
      assert.equal(invoice.status,200); assert.equal(invoice.data.stage,'Ready for collection');
      assert.equal((await tech.call(route+'/collection',{version:5,recipient:'Recipient'})).status,200);
    });
    await t.test('invoice, receipts and handover survive restart',async () => {
      await stop(); startServer(); await ready(); await owner.login('owner@autohub.local');
      const {invoice}= (await owner.call(jobPath)).data;
      assert.equal(invoice.stage,'Collected'); assert.equal(invoice.balance,0); assert.equal(invoice.payments.length,2);
    });

    const dealerQueue = (await salesAgent.call('/dealership')).data;
    const listingVehicle = dealerQueue.find(r => r.chassis === 'DEMO-FIT-003');
    const dealerPath = '/dealership/'+listingVehicle.id;
    const detail = async () => (await salesAgent.call(dealerPath)).data;
    const dealerStock = async () => (await owner.call('/inventory-summary')).data;
    await t.test('dealership queue contains resale stock and enforces tenant and role access',async () => {
      assert.equal(listingVehicle.stage,'Preparation');
      assert.equal(dealerQueue.some(r=>r.chassis==='DEMO-PARTS-DONOR-005'),false);
      assert.equal((await partner.call(dealerPath)).status,404);
      assert.equal((await stores.call('/dealership')).status,403);
      assert.equal((await tech.call(dealerPath)).status,403);
      assert.equal((await finance.call(dealerPath+'/prepare',{version:listingVehicle.version,note:'Verified',cost:0})).status,403);
      assert.equal((await salesAgent.call(dealerPath+'/sale',{version:listingVehicle.version,buyer:'Test buyer',price:52500})).status,409);
    });
    await t.test('preparation costs reach the vehicle ledger once and listing revisions preserve history',async () => {
      const version=listingVehicle.version;
      const prep={version,note:'Interior cleaned, inspection completed',cost:350.25};
      assert.equal((await salesAgent.call(dealerPath+'/prepare',{...prep,cost:-1})).status,400);
      assert.equal((await salesAgent.call(dealerPath+'/prepare',prep)).status,204);
      assert.equal((await salesAgent.call(dealerPath+'/prepare',prep)).status,409);
      assert.equal((await detail()).cost,42350.25);
      const ledger=(await owner.call('/vehicles/'+listingVehicle.id)).data;
      assert.equal(ledger.costs.filter(c=>c.category==='Preparation').length,1);
      const listing={version:version+1,description:'Inspected Honda Fit',askingPrice:54000};
      assert.equal((await salesAgent.call(dealerPath+'/listing',{...listing,askingPrice:0})).status,400);
      assert.equal((await salesAgent.call(dealerPath+'/listing',listing)).status,204);
      assert.equal((await salesAgent.call(dealerPath+'/listing',{...listing,version:version+2,askingPrice:53000})).status,204);
      assert.equal((await detail()).deal.askingPrice,53000);
    });
    await t.test('a whole vehicle sells once, leaves stock at its exact cost and carries a margin snapshot',async () => {
      const before=await dealerStock(), version=(await detail()).row.version;
      const sale={version,buyer:'Dealer test customer',price:52000.75};
      assert.equal((await salesAgent.call(dealerPath+'/sale',{...sale,price:40000})).status,400);
      const result=await Promise.all([salesAgent.call(dealerPath+'/sale',sale),owner.call(dealerPath+'/sale',sale)]);
      assert.deepEqual(result.map(r=>r.status).sort(),[204,409]);
      const after=await dealerStock(), record=await detail();
      assert.equal(before.vehicleStockCost-after.vehicleStockCost,42350.25);
      assert.equal(after.revenue,before.revenue);
      assert.equal(record.row.stage,'Awaiting payment'); assert.equal(record.row.balance,52000.75);
      assert.equal(record.paid,0); assert.equal(record.deal.saleCost,42350.25);
      assert.equal((await owner.call('/vehicles/'+listingVehicle.id+'/profitability')).data.vehicleSale.margin,9650.50);
      assert.equal((await owner.call('/vehicles/'+listingVehicle.id+'/costs',{version:record.row.version,category:'Repair',amount:20,date,note:'Late cost'})).status,409);
    });
    await t.test('dealership payments retain cents, validate references and protect against replay and overpayment',async () => {
      const version=(await detail()).row.version;
      const pay={version,requestId:randomUUID(),amount:10000.50,method:'BankTransfer',reference:'DEAL-001'};
      assert.equal((await salesAgent.call(dealerPath+'/payments',pay)).status,403);
      assert.equal((await partner.call(dealerPath+'/payments',pay)).status,404);
      assert.equal((await finance.call(dealerPath+'/payments',{...pay,reference:''})).status,400);
      assert.equal((await finance.call(dealerPath+'/payments',pay)).status,204);
      assert.equal((await finance.call(dealerPath+'/payments',pay)).status,204);
      assert.equal((await finance.call(dealerPath+'/payments',{...pay,amount:20})).status,409);
      const r=await detail();
      assert.equal(r.deal.receipts.length,1); assert.equal(r.row.balance,42000.25);
      assert.equal((await finance.call(dealerPath+'/payments',{...pay,version:r.row.version,requestId:randomUUID(),amount:42000.26})).status,400);
      assert.equal((await salesAgent.call(dealerPath+'/handover',{version:r.row.version,recipient:'Buyer'})).status,409);
    });
    await t.test('settlement and physical handover happen once and survive restart',async () => {
      const payment={version:(await detail()).row.version,method:'Cash',amount:42000.25};
      const result=await Promise.all([finance.call(dealerPath+'/payments',{...payment,requestId:randomUUID()}),owner.call(dealerPath+'/payments',{...payment,requestId:randomUUID()})]);
      assert.deepEqual(result.map(r=>r.status).sort(),[204,409]);
      const r=await detail(), handover={version:r.row.version,recipient:'Buyer representative'};
      assert.equal(r.row.stage,'Ready for handover'); assert.equal(r.row.balance,0);
      assert.equal((await finance.call(dealerPath+'/handover',handover)).status,403);
      assert.equal((await salesAgent.call(dealerPath+'/handover',{...handover,recipient:' '})).status,400);
      assert.equal((await salesAgent.call(dealerPath+'/handover',handover)).status,204);
      assert.equal((await salesAgent.call(dealerPath+'/handover',handover)).status,409);
      await stop(); startServer(); await ready(); await owner.login('owner@autohub.local');
      const stored=(await owner.call(dealerPath)).data;
      assert.equal(stored.row.stage,'Handed over'); assert.equal(stored.deal.recipient,handover.recipient);
      assert.equal(stored.deal.receipts.length,2); assert.equal(stored.paid,52000.75);
      assert.ok(stored.history.some(e=>e.action==='Vehicle handed over' && e.actor==='Demo sales agent'));
    });

    const branchStock = async () => (await stores.call('/branches')).data;
    const wh = {code:'NORTH',name:'North warehouse'};
    await t.test('branches are tenant scoped and managers control branch creation',async () => {
      assert.equal((await tech.call('/branches')).status,403);
      assert.equal((await stores.call('/branches',wh)).status,403);
      assert.equal((await owner.call('/branches',wh)).status,204);
      assert.equal((await owner.call('/branches',{...wh,code:'north'})).status,409);
      assert.equal((await partner.call('/branches')).data.branches.some(b=>b.code==='NORTH'),false);
      assert.ok((await branchStock()).branches.some(b=>b.code==='MAIN'));
    });
    await t.test('dispatch and receipt preserve cost and block consumption while in transit',async () => {
      const p=(await branchStock()).stock.find(p=>p.kind==='Part' && p.movable);
      const base=(await owner.call('/inventory-summary')).data;
      const body={kind:'Part',itemId:p.id,requestId:randomUUID(),version:p.version,origin:'MAIN',destination:'NORTH',note:'Move to north warehouse'};
      assert.equal((await stores.call('/branches/transfers',{...body,destination:'MAIN'})).status,400);
      const results=await Promise.all([stores.call('/branches/transfers',body),owner.call('/branches/transfers',{...body,requestId:randomUUID()})]);
      assert.deepEqual(results.map(r=>r.status).sort(),[204,409]);
      const mid=await branchStock();
      const transfer=mid.transfers.find(t=>t.itemId===p.id);
      const held=mid.stock.find(s=>s.id===p.id);
      assert.equal(held.status,'InTransit');assert.equal(held.branchCode,'MAIN');
      assert.equal((await stores.call('/branches/transfers',{...body,requestId:transfer.id})).status,204);
      assert.equal((await owner.call('/parts/'+p.id+'/scrap',{version:held.version,note:'Cannot scrap in transit'})).status,409);
      const sale={requestId:randomUUID(),customerName:'Counter buyer',lines:[{partId:p.id,version:held.version,price:98000}],paidAmount:0};
      assert.equal((await owner.call('/sales',sale)).status,409);
      const moving=(await owner.call('/inventory-summary')).data;
      assert.equal(moving.partStockCost,base.partStockCost);assert.equal(moving.availableParts,base.availableParts-1);
      const path='/branches/transfers/'+transfer.id+'/receipt';
      assert.equal((await partner.call(path,{destination:'NORTH',bin:'A7'})).status,404);
      assert.equal((await stores.call(path,{destination:'MAIN',bin:'A7'})).status,400);
      assert.equal((await stores.call(path,{destination:'NORTH',bin:''})).status,400);
      assert.equal((await stores.call(path,{destination:'NORTH',bin:'A7'})).status,204);
      assert.equal((await stores.call(path,{destination:'NORTH',bin:'A7'})).status,204);
      const after=(await owner.call('/parts/'+p.id)).data;
      assert.equal(after.part.branchCode,'NORTH');assert.equal(after.part.location,'A7');assert.equal(after.part.status,'Available');
      assert.equal(after.movements.filter(m=>m.kind==='Branch receipt').length,1);
      assert.equal((await owner.call('/inventory-summary')).data.availableParts,base.availableParts);
    });
    await t.test('vehicle transit blocks dealership work, then restores the original stage at the receiving branch',async () => {
      const v=(await branchStock()).stock.find(s=>s.reference==='DEMO-COROLLA-002');
      const body={kind:'Vehicle',itemId:v.id,requestId:randomUUID(),version:v.version,origin:'MAIN',destination:'NORTH',note:'Move repair vehicle'};
      assert.equal((await stores.call('/branches/transfers',body)).status,204);
      const mid=(await owner.call('/vehicles/'+v.id)).data.vehicle;
      assert.equal(mid.status,'InTransit');
      assert.notEqual((await salesAgent.call('/dealership/'+v.id+'/prepare',{version:mid.version,note:'Inspect car',cost:0})).status,204);
      assert.equal((await stores.call('/branches/transfers/'+body.requestId+'/receipt',{destination:'NORTH'})).status,204);
      await stop();startServer();await ready();await owner.login('owner@autohub.local');
      const received=(await owner.call('/vehicles/'+v.id)).data.vehicle;
      assert.equal(received.branchCode,'NORTH');assert.equal(received.status,v.status);
      const history=(await owner.call('/branches')).data.transfers.find(t=>t.id===body.requestId);
      assert.ok(history.receivedAt);assert.equal(history.receivedBy,'Demo inventory clerk');
    });

    await t.test('logout removes access to private records', async () => { assert.equal((await owner.call('/logout', {})).status, 204); assert.equal((await owner.call('/vehicles')).status, 401); });
  } finally { await stop(); }
});
