# AutoHub automotive operations

A development build prepared by Shadowroot for the proposed partnership with PitchCode Labs. The application runs locally with synthetic records and includes the vehicle foundation, dismantling, recovered-parts inventory, counter sales and workshop jobs. Commercial ownership remains subject to agreement.

## Run locally

Requirements: Node.js 22.12+ or 24+, npm, and the .NET 10 SDK. In this workspace, the startup script also detects the SDK installed under `../../work/tools/dotnet`.

From this folder, run:

```powershell
.\Start-AutoHub.ps1
```

Open [the local workspace](http://127.0.0.1:5080). The script installs frontend dependencies if absent, builds the interface, and starts the API. Keep its terminal running. Stop it with Ctrl+C.

| Demo account | Email | Password |
|---|---|---|
| Founding business owner | owner@autohub.local | DemoOnly-2026! |
| Read-only parts clerk | clerk@autohub.local | DemoOnly-2026! |
| Owner of a separate demo tenant | partner@autohub.local | DemoOnly-2026! |
| Inventory and counter operator | stores@autohub.local | DemoOnly-2026! |
| Workshop finance | finance@autohub.local | DemoOnly-2026! |
| Workshop technician | tech@autohub.local | DemoOnly-2026! |
| Sales agent | sales@autohub.local | DemoOnly-2026! |

These credentials are deliberately public and work only with this local development setup. The server refuses to start outside the Development environment and rejects non-loopback requests. Do not enter real customer or staff records into this build.

## Implemented

- Cookie-based sign-in and sign-out, role policies and antiforgery validation for writes.
- Tenant-scoped vehicles, costs, history and audit entries; membership comes from authenticated credentials.
- Dashboard showing the vehicle register, processing stages, recorded acquired-vehicle cost and pending commitments separately.
- Vehicle creation, search, filtering and CSV export; normalised chassis uniqueness per business.
- Processing-route decisions before repair/dismantling begins; permitted lifecycle transitions with notes.
- A per-vehicle ledger combining acquisition cost and additional costs using C# decimals.
- Actor attribution and dated status history; optimistic concurrency protection for writes.
- Durable local SQLite database; sample data is created once on an empty database.
- Mobile-responsive interface, native dialogs and role-sensitive actions.
- Dismantling jobs, draft correction/removal, exact-cent cost allocation and stock release.
- Donor-traced parts, locations, condition, references and printable text labels.
- Counter sales, part payments, balances, sequential numbers, demo receipts and full-sale returns.
- Audited movements, write-offs, idempotency and safeguards against double sale.
- Donor-level sales margins and remaining stock without double counting.

Try Dismantling to start recovery for the assessed Nissan Dualis. Alternatively, open Parts inventory to inspect seven available items from a separate synthetic Nissan Note donor. Sell its engine for K13,500 and record K5,000 received: the balance is K8,500 and margin is K3,700 against K9,800 allocated cost. Record a later payment or owner-approved full return to inspect reversals.

## Technician workflow

Sign in as the workshop technician, or choose Workshop as an owner or manager. Select **Book vehicle** and enter the customer, vehicle, registration or chassis, appointment and concern. Customer vehicles stay outside owned stock.

Open the booking, record findings and proposed work, enter the total estimate and select the individual parts to submit for customer approval. Record the representative, decision, contact method and confirmation note. Staff record decisions received from customers. Revising the inspection before the first issue requires a fresh decision.

Select **Issue part** when handing approved stock to the technician. The part leaves available inventory at its donor-allocated cost and appears on the job and donor ledger. Proposed parts remain available to other jobs and the sales counter until issue. Complete the job with a note describing the work and any unused approved parts. An issue and a sale cannot both consume the same unit. Electronic signatures and issue returns remain open.

## Workshop billing and collection

Finance signs in to the workshop billing queue. Open a completed job and review the approved estimate and work. Issue one bundled invoice for the completed work and parts at or below the approved estimate. The invoice snapshots its customer, vehicle, description, total and issue details. Zero-charge jobs also receive an invoice.

Record confirmed cash, mobile money, card or bank payments against that invoice. Electronic payments require a reference. Each receipt updates the job balance. The queue shows which invoices are awaiting payment and which vehicles are ready for collection. The Print action produces a local demonstration invoice. These payments are workshop records and do not initiate transfers or provide fiscal integration. Counter sales totals cover counter sales only.

Once the balance reaches zero, a technician can confirm physical collection and enter the recipient. The job history retains the recipient, releasing staff member and handover time. Owners and managers can perform both finance and technician actions. Workshop credits, refunds and credit releases are outside this increment.

## Dealership workflow

Select **Dealership** from the workspace navigation. Sales and finance keep their existing sign-in landing screens. Use the sales or finance demo account listed above. Owners and managers can perform both roles.

1. **Sales** selects an owned resale vehicle under assessment, in repair or ready for sale. The demo Honda Fit and Toyota Corolla are eligible. Record completed preparation and any additional cost. This adds the cost once to the vehicle ledger.
2. **Sales** creates an internal listing with a description and asking price. Revisions remain visible in the vehicle history. Confirm the buyer and agreed sale price to sell the vehicle. Gross margin uses the acquisition and direct costs captured at sale. An owner or manager records any below-cost sale.
3. **Finance** opens the vehicle settlements queue and records confirmed receipts. Partial payments retain the balance in ZMW. Electronic payments require a reference. Settlement moves the vehicle into the handover queue.
4. **Sales** confirms physical delivery to a named recipient. The deal retains its receipts, handover time and actor history. Workshop, counter sales and dealership settlement records are separate.

Listings are local to AutoHub. The module records payments and physical handover. Public marketplace publishing, bank collection, statutory documents, financing, sale reversals and ownership registry updates are outside this increment.

## Branch stock and transfers

Owners and managers can add branches under **Branches**. Managers and warehouse staff (the stores demo account) can dispatch and receive individual vehicles and parts anywhere within their tenant. Existing records and new acquisitions start at MAIN (Main yard). Recovered parts inherit their donor's branch. Select a working branch to see on-hand stock, incoming deliveries and transfer history. A vehicle's last confirmed branch appears in its ledger. Parts also retain their shelf or bin.

Dispatch an available part or an eligible owned vehicle to a different branch. Dispatch removes the item from available stock, keeps its recorded value, and blocks sale or issue. At the receiving branch, confirm physical arrival under Incoming and record the destination shelf for a part. Receipt restores the vehicle's prior processing stage or makes the part available. Each transfer records both staff members and timestamps.

The local ASP.NET application is the shared system of record. The Vercel build (`npm run build:demo`) is a standalone interactive branch demonstration using synthetic stock and browser-local storage. Select the manager or warehouse view to try dispatch and receipt. This deployment does not connect to local SQLite or share records between browsers.

## Stack and storage

React and TypeScript frontend, Vite build, ASP.NET Core 10 API, Entity Framework Core and SQLite for local development. SQLite lets the first increment run without provisioning infrastructure. PostgreSQL remains the proposed production database; provider migration, versioned migrations and PostgreSQL-specific tests remain to be implemented.

The API serves the built frontend from `server/wwwroot`. Local data and development session keys are written under `server/data` unless `AUTOHUB_DATA_DIR` is set. They are excluded from source archives. Fresh databases use `EnsureCreated`; existing foundation databases receive additive inventory, workshop and dealership upgrades through version 6 that preserve old records. Formal PostgreSQL migrations remain open.

## Development and checks

Build the frontend:

```powershell
npm.cmd ci
npm.cmd run build
```

Build the API:

```powershell
dotnet build server/AutoHub.Api.csproj
```

Run integration checks after building the API:

```powershell
$env:DOTNET_PATH = (Get-Command dotnet).Source
npm.cmd test
```

Tests start a separate API on `127.0.0.1:5089` and use a fresh database under the workspace `work/api-tests` folder. They check authentication, antiforgery, role restrictions, tenant isolation, duplicate chassis handling, money validation, cost totals, route/lifecycle rules, concurrent writes, persistence and sign-out. The suite also covers dismantling, allocations, draft correction, sales, payments, returns, write-offs and conflicting sales. They never use the demonstration database on port 5080.

For frontend development, run the API on port 5080 and `npm.cmd run dev` in a second terminal; Vite proxies API requests from port 5173. The complete single-server build on port 5080 is the default review target.

## Next increment

1. Complete remaining M1 work: vehicle attachment handling, fuller audit review, route decision history, production database migrations and explicit permission coverage for all planned staff roles.
2. Add scannable labels, partial returns and approved late-cost adjustments; verify print and mobile behavior.
3. Add pre-sale deposits, money accounts, internal transfers and accountant-reviewed accounting entries for vehicle sales.
4. Resolve ZRA invoicing, personal-data hosting/registration, backup recovery targets, support ownership and production identity before operational launch.

See `docs/BUILD_STATUS.md` for the milestone boundary and verification record. No ownership or revenue-sharing option is hard-coded into the software.
