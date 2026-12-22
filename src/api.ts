export type Vehicle = { branchCode: string; id: string; make: string; model: string; year: number; chassis: string; registration: string; supplier: string; route: string; status: string; acquisitionCost: number; acquisitionDate: string; totalCost: number; additionalCost: number; version: number };
export type Cost = { id: string; category: string; amount: number; date: string; note: string; createdBy: string };
export type History = { id: string; from: string; to: string; note: string; createdBy: string; createdAt: string };
export type Detail = { vehicle: Vehicle; costs: Cost[]; history: History[]; nextStatuses: string[] };
export type Session = { authenticated: boolean; csrfToken: string; user: { name: string; role: string; tenant: string } | null; demo: boolean };
let csrfToken = '';
export async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, { credentials: 'same-origin', method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(body === undefined ? {} : { 'X-CSRF-TOKEN': csrfToken }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || (response.status === 401 ? 'Please sign in again.' : response.status === 403 ? 'Your role cannot make this change.' : `Request failed (${response.status}). Please try again.`));
  }
  return response.status === 204 ? undefined as T : response.json();
}
export async function session() { const data = await request<Session>('/session'); csrfToken = data.csrfToken; return data; }
export const money = (n: number) => new Intl.NumberFormat('en-ZM', { style: 'currency', currency: 'ZMW', maximumFractionDigits: 2 }).format(n);
export const label = (value: string) => ({ InTransit: 'In transit', PendingConfirmation: 'Pending confirmation', UnderAssessment: 'Under assessment', InRepair: 'In repair', ReadyForSale: 'Ready for sale', RepairAndResell: 'Repair and resell', ResellAsIs: 'Resell as is' }[value] ?? value);
export const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const date = (s: string) => new Date(s.length === 10 ? `${s}T12:00:00` : s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
