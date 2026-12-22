using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace AutoHub;

public static class InventoryModule
{
    private static readonly string[] Methods = ["Cash", "MobileMoney", "BankTransfer", "Card"];
    private static bool NonnegativeMoney(decimal n) => n >= 0 && n <= 999_999_999.99m && decimal.Round(n, 2) == n;
    internal static bool PaymentMethod(string? method, string? reference) => Methods.Contains(method ?? "") && (method == "Cash" || Rules.Text(reference, 2, 120));
    private static AuditEvent Audit(AppDb db, HttpContext c, string action, Guid id, string detail) => new() { TenantId = db.CurrentTenant, Actor = c.User.Identity!.Name!, Action = action, EntityId = id, Detail = detail };
    private static StockMovement Movement(AppDb db, HttpContext c, Part part, Guid reference, string kind, int quantity, string note) => new() { TenantId = db.CurrentTenant, PartId = part.Id, ReferenceId = reference, Kind = kind, QuantityDelta = quantity, Cost = part.AllocatedCost, Note = note, CreatedBy = c.User.Identity!.Name! };

    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/dismantling", async (AppDb db) =>
        {
            var jobs = await db.DismantleJobs.Include(x => x.Parts).AsNoTracking().ToListAsync();
            var vehicles = await db.Vehicles.Include(x => x.Costs).AsNoTracking().ToDictionaryAsync(x => x.Id);
            return Results.Ok(jobs.OrderByDescending(x => x.CreatedAt).Select(j => JobView(j, vehicles[j.VehicleId])));
        });

        api.MapPost("/dismantling", async (StartDismantleInput input, AppDb db, HttpContext c) =>
        {
            using var tx = await db.Database.BeginTransactionAsync();
            var vehicle = await db.Vehicles.Include(x => x.Costs).SingleOrDefaultAsync(x => x.Id == input.VehicleId);
            if (vehicle is null) return Results.NotFound(new { error = "Vehicle not found." });
            if (vehicle.Version != input.Version) return Results.Conflict(new { error = "Vehicle changed. Reload before starting dismantling." });
            if (vehicle.Route != "Dismantle" || vehicle.Status is not ("UnderAssessment" or "Dismantling")) return Results.Conflict(new { error = "Choose the dismantle route and assess the acquired vehicle first." });
            if (!Rules.Text(input.Note, 3, 500)) return Results.BadRequest(new { error = "Explain the dismantling decision." });
            if (await db.DismantleJobs.AnyAsync(x => x.VehicleId == vehicle.Id)) return Results.Conflict(new { error = "This vehicle already has a dismantling job." });
            var job = new DismantleJob { TenantId = db.CurrentTenant, VehicleId = vehicle.Id, CreatedBy = c.User.Identity!.Name! };
            db.DismantleJobs.Add(job);
            if (vehicle.Status != "Dismantling") db.History.Add(new StatusEvent { TenantId = db.CurrentTenant, VehicleId = vehicle.Id, From = vehicle.Status, To = "Dismantling", Note = input.Note!.Trim(), CreatedBy = c.User.Identity!.Name! });
            vehicle.Status = "Dismantling"; vehicle.Version++;
            db.Audit.Add(Audit(db, c, "DismantlingStarted", job.Id, input.Note!.Trim()));
            await db.SaveChangesAsync(); await tx.CommitAsync();
            return Results.Created($"/api/dismantling/{job.Id}", JobView(job, vehicle));
        }).RequireAuthorization("Manage");

        api.MapGet("/dismantling/{id:guid}", async (Guid id, AppDb db) =>
        {
            var job = await db.DismantleJobs.Include(x => x.Parts).AsNoTracking().SingleOrDefaultAsync(x => x.Id == id);
            if (job is null) return Results.NotFound(new { error = "Dismantling job not found." });
            var vehicle = await db.Vehicles.Include(x => x.Costs).AsNoTracking().SingleAsync(x => x.Id == job.VehicleId);
            return Results.Ok(JobView(job, vehicle));
        });

        api.MapPost("/dismantling/{id:guid}/parts", async (Guid id, PartInput input, AppDb db, HttpContext c) =>
        {
            var job = await db.DismantleJobs.Include(x => x.Parts).SingleOrDefaultAsync(x => x.Id == id);
            if (job is null) return Results.NotFound(new { error = "Dismantling job not found." });
            if (job.Status != "Draft" || job.Version != input.Version) return Results.Conflict(new { error = "The job changed or its allocation is already finalised. Reload it." });
            if (job.Parts.Count >= 200) return Results.BadRequest(new { error = "This release supports up to 200 individually tracked parts per donor." });
            if (!Rules.Text(input.Name, 2, 100) || !Rules.Text(input.Category, 2, 60) || !new[] { "A", "B", "C" }.Contains(input.Grade ?? "") || !Rules.Text(input.Location, 1, 80) || (input.Reference?.Length ?? 0) > 120 || !Rules.Money(input.EstimatedValue) || !Rules.Money(input.AskingPrice))
                return Results.BadRequest(new { error = "Enter a name, category, grade, location, positive estimated value and asking price with at most two decimals." });
            var branch = await db.Vehicles.Where(v => v.Id == job.VehicleId).Select(v => v.BranchCode).SingleAsync();
            var part = new Part { BranchCode = branch, TenantId = db.CurrentTenant, DismantleJobId = job.Id, VehicleId = job.VehicleId, Name = input.Name!.Trim(), Category = input.Category!.Trim(), Grade = input.Grade!, Location = input.Location!.Trim(), Reference = input.Reference?.Trim() ?? "", EstimatedValue = input.EstimatedValue, AskingPrice = input.AskingPrice, CreatedBy = c.User.Identity!.Name! };
            part.Code = "AH-" + part.Id.ToString("N")[..10].ToUpperInvariant();
            db.Parts.Add(part); job.Version++;
            db.Audit.Add(Audit(db, c, "PartRecoveredDraft", part.Id, $"{part.Code}: {part.Name}"));
            await db.SaveChangesAsync();
            return Results.Created($"/api/parts/{part.Id}", new { part.Id, job.Version });
        }).RequireAuthorization("Inventory");

        api.MapPost("/dismantling/{id:guid}/parts/{partId:guid}/edit", async (Guid id, Guid partId, PartInput input, AppDb db, HttpContext c) =>
        {
            var job = await db.DismantleJobs.Include(x => x.Parts).SingleOrDefaultAsync(x => x.Id == id);
            var part = job?.Parts.SingleOrDefault(x => x.Id == partId);
            if (job is null || part is null) return Results.NotFound(new { error = "Draft part not found." });
            if (job.Status != "Draft" || job.Version != input.Version || part.Status != "Draft") return Results.Conflict(new { error = "Only an unchanged draft recovery list can be corrected." });
            if (!Rules.Text(input.Name, 2, 100) || !Rules.Text(input.Category, 2, 60) || !new[] { "A", "B", "C" }.Contains(input.Grade ?? "") || !Rules.Text(input.Location, 1, 80) || (input.Reference?.Length ?? 0) > 120 || !Rules.Money(input.EstimatedValue) || !Rules.Money(input.AskingPrice)) return Results.BadRequest(new { error = "Enter valid part details, positive estimated value and asking price." });
            db.Audit.Add(Audit(db, c, "DraftPartCorrected", part.Id, $"{part.Name} → {input.Name}; estimate {part.EstimatedValue:0.00} → {input.EstimatedValue:0.00}"));
            part.Name = input.Name!.Trim(); part.Category = input.Category!.Trim(); part.Grade = input.Grade!; part.Location = input.Location!.Trim(); part.Reference = input.Reference?.Trim() ?? ""; part.EstimatedValue = input.EstimatedValue; part.AskingPrice = input.AskingPrice; part.Version++; job.Version++;
            await db.SaveChangesAsync(); return Results.Ok(new { part.Id, job.Version });
        }).RequireAuthorization("Inventory");
        api.MapPost("/dismantling/{id:guid}/parts/{partId:guid}/remove", async (Guid id, Guid partId, VersionNoteInput input, AppDb db, HttpContext c) =>
        {
            var job = await db.DismantleJobs.Include(x => x.Parts).SingleOrDefaultAsync(x => x.Id == id);
            var part = job?.Parts.SingleOrDefault(x => x.Id == partId);
            if (job is null || part is null) return Results.NotFound(new { error = "Draft part not found." });
            if (job.Status != "Draft" || job.Version != input.Version || part.Status != "Draft") return Results.Conflict(new { error = "Released stock cannot be removed from its recovery list." });
            if (!Rules.Text(input.Note, 3, 500)) return Results.BadRequest(new { error = "Explain the draft correction." });
            db.Audit.Add(Audit(db, c, "DraftPartRemoved", part.Id, $"{part.Code}: {part.Name}; estimate {part.EstimatedValue:0.00}; {input.Note}"));
            db.Parts.Remove(part); job.Version++; await db.SaveChangesAsync(); return Results.Ok(new { job.Version });
        }).RequireAuthorization("Inventory");

        api.MapPost("/dismantling/{id:guid}/finalise", async (Guid id, VersionNoteInput input, AppDb db, HttpContext c) =>
        {
            using var tx = await db.Database.BeginTransactionAsync();
            var job = await db.DismantleJobs.Include(x => x.Parts).SingleOrDefaultAsync(x => x.Id == id);
            if (job is null) return Results.NotFound(new { error = "Dismantling job not found." });
            if (job.Status != "Draft" || job.Version != input.Version) return Results.Conflict(new { error = "This job changed or is already finalised." });
            if (job.Parts.Count == 0 || !Rules.Text(input.Note, 3, 500)) return Results.BadRequest(new { error = "Recover at least one part and enter a finalisation note. Include all residual parts and scrap in the recovery list." });
            var vehicle = await db.Vehicles.Include(x => x.Costs).SingleAsync(x => x.Id == job.VehicleId);
            if (vehicle.Status != "Dismantling") return Results.Conflict(new { error = "The vehicle is no longer in dismantling." });
            job.CostPool = vehicle.AcquisitionCost + vehicle.Costs.Sum(x => x.Amount);
            Allocation.Apply(job.CostPool, job.Parts);
            foreach (var part in job.Parts) { part.Status = "Available"; part.Version++; db.StockMovements.Add(Movement(db, c, part, job.Id, "Recovered", 1, input.Note!.Trim())); }
            job.Status = "Finalised"; job.FinalisedAt = DateTimeOffset.UtcNow; job.Version++;
            db.History.Add(new StatusEvent { TenantId = db.CurrentTenant, VehicleId = vehicle.Id, From = vehicle.Status, To = "Dismantled", Note = input.Note!.Trim(), CreatedBy = c.User.Identity!.Name! });
            vehicle.Status = "Dismantled"; vehicle.Version++;
            db.Audit.Add(Audit(db, c, "AllocationFinalised", job.Id, $"Cost pool {job.CostPool:0.00}; {job.Parts.Count} parts. {input.Note}"));
            await db.SaveChangesAsync(); await tx.CommitAsync();
            return Results.Ok(JobView(job, vehicle));
        }).RequireAuthorization("Manage");

        api.MapGet("/parts", async (AppDb db) =>
        {
            var parts = await db.Parts.AsNoTracking().ToListAsync();
            var vehicles = await db.Vehicles.AsNoTracking().ToDictionaryAsync(x => x.Id);
            return Results.Ok(parts.OrderBy(x => x.Name).Select(p => PartView(p, vehicles[p.VehicleId])));
        });
        api.MapGet("/parts/{id:guid}", async (Guid id, AppDb db) =>
        {
            var part = await db.Parts.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id);
            if (part is null) return Results.NotFound(new { error = "Part not found." });
            var vehicle = await db.Vehicles.AsNoTracking().SingleAsync(x => x.Id == part.VehicleId);
            var movements = await db.StockMovements.Where(x => x.PartId == id).AsNoTracking().ToListAsync();
            return Results.Ok(new { part = PartView(part, vehicle), movements = movements.OrderByDescending(x => x.CreatedAt).Select(x => new { x.Id, x.Kind, x.QuantityDelta, x.Cost, x.Note, x.CreatedAt, x.CreatedBy }) });
        });
        api.MapPost("/parts/{id:guid}", async (Guid id, PartEditInput input, AppDb db, HttpContext c) =>
        {
            var part = await db.Parts.SingleOrDefaultAsync(x => x.Id == id);
            if (part is null) return Results.NotFound(new { error = "Part not found." });
            if (part.Version != input.Version || part.Status is not ("Available" or "Draft")) return Results.Conflict(new { error = "This part changed or is no longer editable." });
            if (!Rules.Text(input.Location, 1, 80) || !Rules.Money(input.AskingPrice) || (input.Reference?.Length ?? 0) > 120) return Results.BadRequest(new { error = "Enter a location, valid asking price and a reference no longer than 120 characters." });
            db.Audit.Add(Audit(db, c, "PartUpdated", id, $"Location {part.Location} → {input.Location}; asking price {part.AskingPrice:0.00} → {input.AskingPrice:0.00}"));
            part.Location = input.Location!.Trim(); part.AskingPrice = input.AskingPrice; part.Reference = input.Reference?.Trim() ?? ""; part.Version++;
            await db.SaveChangesAsync();
            return Results.Ok(PartView(part, await db.Vehicles.SingleAsync(x => x.Id == part.VehicleId)));
        }).RequireAuthorization("Inventory");
        api.MapPost("/parts/{id:guid}/scrap", async (Guid id, VersionNoteInput input, AppDb db, HttpContext c) =>
        {
            var part = await db.Parts.SingleOrDefaultAsync(x => x.Id == id);
            if (part is null) return Results.NotFound(new { error = "Part not found." });
            if (part.Status != "Available" || part.Version != input.Version) return Results.Conflict(new { error = "Only an available, unchanged part can be written off." });
            if (!Rules.Text(input.Note, 3, 500)) return Results.BadRequest(new { error = "Enter a reason for the stock write-off." });
            part.Status = "Scrapped"; part.Version++;
            db.StockMovements.Add(Movement(db, c, part, part.Id, "Scrapped", -1, input.Note!.Trim()));
            db.Audit.Add(Audit(db, c, "PartScrapped", id, input.Note!.Trim()));
            await db.SaveChangesAsync(); return Results.Ok(new { part.Id, part.Status, part.Version });
        }).RequireAuthorization("Manage");

        api.MapGet("/sales", async (AppDb db) =>
        {
            var sales = await db.Sales.Include(x => x.Lines).Include(x => x.Payments).AsSplitQuery().AsNoTracking().ToListAsync();
            return Results.Ok(sales.OrderByDescending(x => x.CreatedAt).Select(SaleView));
        });
        api.MapGet("/sales/{id:guid}", async (Guid id, AppDb db) =>
        {
            var sale = await db.Sales.Include(x => x.Lines).Include(x => x.Payments).AsSplitQuery().AsNoTracking().SingleOrDefaultAsync(x => x.Id == id);
            return sale is null ? Results.NotFound(new { error = "Sale not found." }) : Results.Ok(SaleView(sale));
        });
        api.MapPost("/sales", async (SaleInput input, AppDb db, HttpContext c) =>
        {
            if (input.RequestId == Guid.Empty || !Rules.Text(input.CustomerName, 2, 120) || (input.Phone?.Length ?? 0) > 40 || input.Lines is null || input.Lines.Count is < 1 or > 50 || input.Lines.Select(x => x.PartId).Distinct().Count() != input.Lines.Count || input.Lines.Any(x => !Rules.Money(x.Price)) || !NonnegativeMoney(input.PaidAmount) || (input.Reference?.Length ?? 0) > 120)
                return Results.BadRequest(new { error = "Provide a customer, unique parts, positive prices and a valid payment amount." });
            if (input.PaidAmount > 0 && !PaymentMethod(input.Method, input.Reference)) return Results.BadRequest(new { error = "Choose a payment method and provide a reference for non-cash payments." });
            var payload = JsonSerializer.Serialize(input);
            using var tx = await db.Database.BeginTransactionAsync();
            var previous = await db.Sales.Include(x => x.Lines).Include(x => x.Payments).AsSplitQuery().SingleOrDefaultAsync(x => x.RequestId == input.RequestId);
            if (previous is not null) return previous.RequestPayload == payload ? Results.Ok(SaleView(previous)) : Results.Conflict(new { error = "That request reference was already used for a different sale." });
            var ids = input.Lines.Select(x => x.PartId).ToList();
            var parts = await db.Parts.Where(x => ids.Contains(x.Id)).ToListAsync();
            if (parts.Count != ids.Count) return Results.NotFound(new { error = "One or more parts were not found in this business." });
            if (parts.Any(p => p.Status != "Available" || p.Version != input.Lines.Single(x => x.PartId == p.Id).Version)) return Results.Conflict(new { error = "A part was sold or changed. Refresh stock before confirming." });
            if (parts.Any(p => input.Lines.Single(x => x.PartId == p.Id).Price < p.AllocatedCost) && (!input.ConfirmBelowCost || !c.User.IsInRole("Owner") && !c.User.IsInRole("Manager"))) return Results.BadRequest(new { error = "A below-cost sale needs explicit owner or manager approval." });
            var total = input.Lines.Sum(x => x.Price);
            if (total > 999_999_999.99m || input.PaidAmount > total) return Results.BadRequest(new { error = "The payment exceeds the sale total or the total is too large." });
            var counter = await db.DocumentCounters.SingleOrDefaultAsync();
            if (counter is null) { counter = new DocumentCounter { TenantId = db.CurrentTenant }; db.DocumentCounters.Add(counter); }
            var sale = new Sale { TenantId = db.CurrentTenant, Number = $"AH-{counter.NextSale:D6}", RequestId = input.RequestId, RequestPayload = payload, CustomerName = input.CustomerName!.Trim(), Phone = input.Phone?.Trim() ?? "", Total = total, CostOfSales = parts.Sum(x => x.AllocatedCost), CreatedBy = c.User.Identity!.Name! };
            counter.NextSale++; counter.Version++;
            foreach (var part in parts)
            {
                sale.Lines.Add(new SaleLine { TenantId = db.CurrentTenant, PartId = part.Id, VehicleId = part.VehicleId, PartCode = part.Code, Description = part.Name, Price = input.Lines.Single(x => x.PartId == part.Id).Price, Cost = part.AllocatedCost });
                part.Status = "Sold"; part.Version++;
                db.StockMovements.Add(Movement(db, c, part, sale.Id, "Sold", -1, sale.Number));
            }
            if (input.PaidAmount > 0) sale.Payments.Add(new SalePayment { TenantId = db.CurrentTenant, RequestId = input.RequestId, Amount = input.PaidAmount, Method = input.Method!, Reference = input.Reference?.Trim() ?? "", CreatedBy = c.User.Identity!.Name! });
            db.Sales.Add(sale); db.Audit.Add(Audit(db, c, "SaleCompleted", sale.Id, $"{sale.Number}; total {total:0.00}; received {input.PaidAmount:0.00}"));
            await db.SaveChangesAsync(); await tx.CommitAsync();
            return Results.Created($"/api/sales/{sale.Id}", SaleView(sale));
        }).RequireAuthorization("Sell");

        api.MapPost("/sales/{id:guid}/payments", async (Guid id, PaymentInput input, AppDb db, HttpContext c) =>
        {
            if (input.RequestId == Guid.Empty || !Rules.Money(input.Amount) || !PaymentMethod(input.Method, input.Reference) || (input.Reference?.Length ?? 0) > 120) return Results.BadRequest(new { error = "Enter a positive payment, payment method and non-cash reference." });
            using var tx = await db.Database.BeginTransactionAsync();
            var sale = await db.Sales.Include(x => x.Lines).Include(x => x.Payments).AsSplitQuery().SingleOrDefaultAsync(x => x.Id == id);
            if (sale is null) return Results.NotFound(new { error = "Sale not found." });
            var previous = await db.SalePayments.SingleOrDefaultAsync(x => x.RequestId == input.RequestId);
            if (previous is not null) return previous.SaleId == id && previous.Direction == "Received" && previous.Amount == input.Amount && previous.Method == input.Method && previous.Reference == (input.Reference?.Trim() ?? "") ? Results.Ok(SaleView(sale)) : Results.Conflict(new { error = "That payment request reference was already used." });
            if (sale.Status != "Completed" || sale.Version != input.Version) return Results.Conflict(new { error = "The sale changed or has been returned. Reload it." });
            if (input.Amount > sale.Total - NetPaid(sale)) return Results.BadRequest(new { error = "The payment exceeds the outstanding balance." });
            db.SalePayments.Add(new SalePayment { TenantId = db.CurrentTenant, SaleId = id, RequestId = input.RequestId, Amount = input.Amount, Method = input.Method!, Reference = input.Reference?.Trim() ?? "", CreatedBy = c.User.Identity!.Name! });
            sale.Version++;
            db.Audit.Add(Audit(db, c, "PaymentRecorded", id, $"{input.Amount:0.00} via {input.Method}"));
            await db.SaveChangesAsync(); await tx.CommitAsync();
            return Results.Ok(SaleView(sale));
        }).RequireAuthorization("Sell");

        api.MapPost("/sales/{id:guid}/return", async (Guid id, ReturnInput input, AppDb db, HttpContext c) =>
        {
            if (input.RequestId == Guid.Empty || !Rules.Text(input.Note, 3, 500)) return Results.BadRequest(new { error = "Provide a return reference and reason." });
            using var tx = await db.Database.BeginTransactionAsync();
            var sale = await db.Sales.Include(x => x.Lines).Include(x => x.Payments).AsSplitQuery().SingleOrDefaultAsync(x => x.Id == id);
            if (sale is null) return Results.NotFound(new { error = "Sale not found." });
            if (sale.VoidRequestId == input.RequestId) return sale.VoidReason == input.Note!.Trim() ? Results.Ok(SaleView(sale)) : Results.Conflict(new { error = "The return reference was already used with a different reason." });
            if (sale.Status != "Completed" || sale.Version != input.Version) return Results.Conflict(new { error = "The sale changed or has already been returned." });
            var ids = sale.Lines.Select(x => x.PartId).ToList();
            var parts = await db.Parts.Where(x => ids.Contains(x.Id)).ToListAsync();
            if (parts.Count != ids.Count || parts.Any(x => x.Status != "Sold")) return Results.Conflict(new { error = "The parts are no longer in the expected sold state." });
            foreach (var part in parts) { part.Status = "Available"; part.Version++; db.StockMovements.Add(Movement(db, c, part, id, "Returned", 1, input.Note!.Trim())); }
            foreach (var payment in sale.Payments.Where(x => x.Direction == "Received").ToList()) db.SalePayments.Add(new SalePayment { TenantId = db.CurrentTenant, SaleId = id, RequestId = Guid.NewGuid(), Direction = "Refund", Amount = payment.Amount, Method = payment.Method, Reference = $"Return of {payment.Id}", CreatedBy = c.User.Identity!.Name! });
            sale.Status = "Voided"; sale.VoidRequestId = input.RequestId; sale.VoidReason = input.Note!.Trim(); sale.Version++;
            db.Audit.Add(Audit(db, c, "SaleReturned", id, input.Note!.Trim()));
            await db.SaveChangesAsync(); await tx.CommitAsync();
            return Results.Ok(SaleView(sale));
        }).RequireAuthorization("Manage");

        api.MapGet("/inventory-summary", async (AppDb db) =>
        {
            var parts = await db.Parts.AsNoTracking().ToListAsync();
            var sales = await db.Sales.Include(x => x.Payments).AsNoTracking().ToListAsync();
            var completed = sales.Where(x => x.Status == "Completed").ToList();
            var movements = await db.StockMovements.Where(x => x.Kind == "Scrapped").AsNoTracking().ToListAsync();
            var finalised = await db.DismantleJobs.Where(x => x.Status == "Finalised").Select(x => x.VehicleId).ToListAsync();
            var vehicles = await db.Vehicles.Include(x => x.Costs).AsNoTracking().ToListAsync();
            var vehicleStock = vehicles.Where(x => !finalised.Contains(x.Id) && x.Status is not ("PendingConfirmation" or "Cancelled" or "Closed" or "Sold")).Sum(x => x.AcquisitionCost + x.Costs.Sum(y => y.Amount));
            var partStock = parts.Where(x => x.Status is "Available" or "InTransit").Sum(x => x.AllocatedCost);
            return Results.Ok(new { availableParts = parts.Count(x => x.Status == "Available"), partStockCost = partStock, vehicleStockCost = vehicleStock, totalStockCost = vehicleStock + partStock, revenue = completed.Sum(x => x.Total), costOfSales = completed.Sum(x => x.CostOfSales), grossMargin = completed.Sum(x => x.Total - x.CostOfSales), cashReceived = sales.Sum(NetPaid), receivables = completed.Sum(x => x.Total - NetPaid(x)), writeOffCost = movements.Sum(x => x.Cost) });
        });

        api.MapGet("/vehicles/{id:guid}/profitability", async (Guid id, AppDb db) =>
        {
            var vehicle = await db.Vehicles.Include(x => x.Costs).AsNoTracking().SingleOrDefaultAsync(x => x.Id == id);
            if (vehicle is null) return Results.NotFound(new { error = "Vehicle not found." });
            var parts = await db.Parts.Where(x => x.VehicleId == id).AsNoTracking().ToListAsync();
            var saleIds = await db.Sales.Where(x => x.Status == "Completed").Select(x => x.Id).ToListAsync();
            var lines = await db.SaleLines.Where(x => x.VehicleId == id && saleIds.Contains(x.SaleId)).AsNoTracking().ToListAsync();
            var vehicleSale = await db.VehicleDeals.AsNoTracking().Where(d => d.VehicleId == id && d.SoldAt != null)
                .Select(d => new { d.SaleNumber, d.SalePrice, d.SaleCost, margin = d.SalePrice - d.SaleCost }).SingleOrDefaultAsync();
            return Results.Ok(new { vehicleSale, totalRecordedCost = vehicle.AcquisitionCost + vehicle.Costs.Sum(x => x.Amount), recoveredParts = parts.Count, workshopIssueCost = parts.Where(x => x.Status == "Issued").Sum(x => x.AllocatedCost), remainingPartCost = parts.Where(x => x.Status is "Available" or "InTransit").Sum(x => x.AllocatedCost), revenue = lines.Sum(x => x.Price), costOfSales = lines.Sum(x => x.Cost), grossMargin = lines.Sum(x => x.Price - x.Cost), writtenOffCost = parts.Where(x => x.Status == "Scrapped").Sum(x => x.AllocatedCost) });
        });
    }

    public static object PartView(Part p, Vehicle v) => new { p.Id, p.BranchCode, p.Code, p.Name, p.Category, p.Grade, p.Location, p.Reference, p.EstimatedValue, p.AskingPrice, p.AllocatedCost, p.Status, p.Version, p.VehicleId, p.DismantleJobId, sourceVehicle = $"{v.Year} {v.Make} {v.Model}", chassis = v.Chassis };
    public static object JobView(DismantleJob j, Vehicle v) => new { j.Id, j.VehicleId, j.Status, j.Version, j.CostPool, j.CreatedAt, j.FinalisedAt, vehicle = $"{v.Year} {v.Make} {v.Model}", chassis = v.Chassis, currentCostPool = v.AcquisitionCost + v.Costs.Sum(x => x.Amount), estimatedTotal = j.Parts.Sum(x => x.EstimatedValue), allocatedTotal = j.Parts.Sum(x => x.AllocatedCost), parts = j.Parts.OrderBy(x => x.CreatedAt).Select(x => PartView(x, v)) };
    public static decimal NetPaid(Sale s) => s.Payments.Sum(x => x.Direction == "Received" ? x.Amount : -x.Amount);
    public static object SaleView(Sale s) => new { s.Id, s.Number, s.CustomerName, s.Phone, s.Status, s.Total, s.CostOfSales, s.Version, s.CreatedAt, s.CreatedBy, s.VoidReason, paid = NetPaid(s), balance = s.Status == "Voided" ? 0 : s.Total - NetPaid(s), grossMargin = s.Status == "Voided" ? 0 : s.Total - s.CostOfSales, lines = s.Lines.Select(x => new { x.Id, x.PartId, x.VehicleId, x.PartCode, x.Description, x.Price, x.Cost }), payments = s.Payments.OrderBy(x => x.CreatedAt).Select(x => new { x.Id, x.Amount, x.Direction, x.Method, x.Reference, x.CreatedAt, x.CreatedBy }) };
}
