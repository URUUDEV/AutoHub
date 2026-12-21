# Build status

21 December 2026 - increment 0.2, prepared by Shadowroot for the proposed AutoHub partnership with PitchCode Labs.

## Working modules

The local application includes vehicles and costs, dismantling jobs, recovered-parts inventory and counter sales. Owners start recovery for an assessed donor. Inventory staff record and correct draft parts. An owner finalises allocation, creating available stock with movements and updating the donor to Dismantled.

Parts carry a unique code, donor, grade, location, fitment reference, estimated value, asking price and allocated cost. Released allocations lock. Location/price changes, draft corrections/removals, write-offs, sales and returns are audited. Printable labels use text references; scannable QR/barcode labels remain open.

Counter sales support individually tracked parts, customer details, recorded payment methods, part payments and balances, sequential numbers, printable demo receipts and full-sale returns. Request IDs protect sales and payments against duplicate processing. Transactional confirmation and part versions prevent double sale.

The donor ledger shows part revenue, cost of parts sold, realised gross margin, remaining part cost and write-offs. Stock summaries count finalised donors through remaining parts, avoiding donor-plus-part double counting.

## Accounting boundary

These are operational calculations, not a completed statutory accounting system. Tax calculation and ZRA fiscal integration are not implemented. Payment entries record confirmed money; they do not initiate bank/mobile-money transfers. Gross margin excludes operating overheads and taxes.

Each part record represents one identifiable unit or set. Full-sale returns restore all parts and reverse recorded receipts once. Partial line returns, exchanges, pre-sale deposits, supplier accounts, money-account reconciliation, internal parts transfers and whole-vehicle sales remain open.

Finalising a dismantling job locks the entire recorded cost pool. Late costs are blocked rather than silently changing inventory or historic sale costs. An approved adjustment workflow is future work. Include all recovered items and the residual shell before finalisation.

## Preservation and upgrade

The existing demonstration database was backed up before changes. Schema version 2 adds new tables/indexes without dropping or rewriting old records. Existing vehicles, costs and users remain. A separate synthetic donor provides seven sample items; no sales revenue is fabricated.

This additive local upgrade uses EF table definitions and a SchemaVersions record. It is not a general migration framework. PostgreSQL integration and formal migrations remain prerequisites for an operational pilot.

## Acceptance still open

- Visual desktop/mobile, keyboard, screen-reader, printed label and receipt checks.
- M1 attachments, audit-review screens and full staff permissions.
- M2 scannable labels and pilot stock-count acceptance.
- M3 late costs, transfers, accounting approval, cash reconciliation, recovery drill and invoicing/hosting decisions.
- Production identity, monitoring, data-protection arrangements, backups and support commitments.

This remains a local Development-only demonstration. No live deployment, signed agreement, IP transfer or subscription billing has occurred. Partnership percentages are not coded into the application.
