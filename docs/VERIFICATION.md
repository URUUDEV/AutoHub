# Verification record

21 December 2026 - increment 0.2.

- Frontend TypeScript and Vite build: passed.
- Backend .NET build: zero warnings and zero errors.
- API integration suite: 32 tests passed, zero failures (one parent scenario and 31 subtests).
- Foundation checks cover authentication, antiforgery, roles, tenant boundaries, chassis uniqueness, money validation, lifecycle, conflicting edits and persistence.
- Dismantling checks cover assessed donors, recovery permissions, draft corrections/removals, exact K28,000 allocation, locked costs and fractional-cent reconciliation.
- A K13,500 engine sale with K9,800 cost produces K3,700 margin, K5,000 recorded cash and K8,500 receivable.
- Sale/payment retries do not duplicate transactions. Two counters racing for one part produce one sale.
- Full returns restore original-cost stock, reverse receipts and clear revenue/receivables once. Stock movements and returned-sale status survive restart.
- Write-offs remove the original allocated cost and cannot be repeated.

The browser connection was unavailable; visual browser, mobile, printing and assistive-technology verification is not claimed. All automated examples use synthetic records. Regulatory certification and accountant acceptance remain open.

The corrected Shadowroot x PitchCode Labs partnership PDF was rendered with Poppler; its six pages were visually inspected. PDF metadata identifies Shadowroot as the author.


## Workshop increment

The full suite passed 37 tests on an isolated SQLite database. Coverage includes booking retries, tenant and role checks, approval and decline evidence, reapproval after inspection changes, out-of-scope parts, cost-preserving stock issues, simultaneous sale and issue attempts, and history after restart. Both application builds passed. Comparing the local upgraded database with its pre-upgrade backup confirmed every existing row was retained and the foreign key check passed. Live checks confirmed technician sign-in, the workshop queue API and both compiled interface assets. Interactive browser verification was blocked by the local preview connection.

## Workshop billing increment

Both builds passed and the full suite passed 42 tests. The billing cases exercise one invoice per completed job, role and tenant checks, amount precision, approval limits, partial and concurrent payments, retry protection, overpayment rejection, zero-charge jobs, settled-only collection, actor attribution and restart persistence. All previous demo database rows survived the schema version 4 upgrade. The foreign-key check passed. Live finance sign-in, the workshop API and compiled assets returned successfully. Component rendering checks covered finance and technician states. Interactive browser and print verification remain open because the preview connection was unavailable.

## Dealership increment

Both application builds passed and the API suite passed 47 tests. The dealership cases exercise role and tenant boundaries, preparation cost posting, listing revisions, competing sales, removing vehicle stock exactly once, realised margin, saved sale cost, receipt replay, overpayment rejection, concurrent settlement, handover and restart persistence. The test Honda Fit sold for ZMW 52,000.75 against ZMW 42,350.25 recorded cost. A ZMW 10,000.50 first receipt left ZMW 42,000.25 for settlement.

The upgraded demo retained every pre-upgrade row and passed the SQLite foreign-key check. Live sales and finance accounts could open the dealership API, the compiled interface assets loaded and both queue components rendered in isolation. Interactive desktop and mobile visual checks were blocked by the local browser preview connection.

## Branch increment

All 50 API tests passed. Branch coverage includes role and tenant isolation, duplicate branch codes, competing dispatches, transfer replay, availability and inventory valuation in transit, sale and scrap rejection, receiving branch and shelf validation, receipt replay, vehicle stage restoration and persistence after restart. The schema 6 upgrade retained all pre-existing records and passed the foreign-key check. Both the full application and the Vercel branch demo builds passed.
