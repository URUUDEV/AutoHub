using Microsoft.EntityFrameworkCore;

namespace AutoHub;

public class VehicleDeal
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid VehicleId { get; set; }
    public string TenantId { get; set; } = "";
    public string Preparation { get; set; } = "";
    public string Listing { get; set; } = "";
    public decimal AskingPrice { get; set; }
    public string Buyer { get; set; } = "";
    public string SaleNumber { get; set; } = "";
    public decimal SalePrice { get; set; }
    public decimal SaleCost { get; set; }
    public DateTimeOffset? SoldAt { get; set; }
    public string Recipient { get; set; } = "";
    public DateTimeOffset? HandoverAt { get; set; }
    public List<DealReceipt> Receipts { get; set; } = [];
}

public class DealReceipt
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid VehicleDealId { get; set; }
    public string TenantId { get; set; } = "";
    public Guid RequestId { get; set; }
    public decimal Amount { get; set; }
    public string Method { get; set; } = "";
    public string Reference { get; set; } = "";
    public string Actor { get; set; } = "";
    public DateTimeOffset At { get; set; } = DateTimeOffset.UtcNow;
}

public partial class AppDb
{
    public DbSet<VehicleDeal> VehicleDeals => Set<VehicleDeal>();
    public DbSet<DealReceipt> DealReceipts => Set<DealReceipt>();
    private void ConfigureDealership(ModelBuilder model)
    {
        var deal = model.Entity<VehicleDeal>();
        deal.HasQueryFilter(d => d.TenantId == CurrentTenant);
        deal.HasOne<Vehicle>().WithOne().HasForeignKey<VehicleDeal>(d => d.VehicleId).OnDelete(DeleteBehavior.Restrict);
        deal.HasMany(d => d.Receipts).WithOne().HasForeignKey(r => r.VehicleDealId).OnDelete(DeleteBehavior.Restrict);
        var receipt = model.Entity<DealReceipt>();
        receipt.HasQueryFilter(r => r.TenantId == CurrentTenant);
        receipt.HasIndex(r => new { r.TenantId, r.RequestId }).IsUnique();
    }
}

public record PreparationInput(int Version, string? Note, decimal Cost);
public record ListingInput(int Version, string? Description, decimal AskingPrice);
public record VehicleSaleInput(int Version, string? Buyer, decimal Price);

public static class Dealership
{
    private static readonly string[] Routes = ["RepairAndResell", "ResellAsIs"];
    private static readonly string[] Stages = ["UnderAssessment", "InRepair", "ReadyForSale", "Prepared", "Listed", "Sold", "Closed"];
    private static IQueryable<Vehicle> Stock(AppDb db) => db.Vehicles.Where(v => Routes.Contains(v.Route) && Stages.Contains(v.Status));
    private static IResult Missing => Results.NotFound(new { error = "Resale vehicle not found." });
    private static IResult Changed => Results.Conflict(new { error = "The vehicle or deal changed. Refresh the record before continuing." });
    private static IResult Invalid(string text) => Results.BadRequest(new { error = text });
    private static decimal Cost(Vehicle v) => v.AcquisitionCost + v.Costs.Sum(c => c.Amount);
    private static decimal Paid(VehicleDeal d) => d.Receipts.Sum(r => r.Amount);
    private static string Stage(Vehicle v, VehicleDeal? d) => v.Status switch {
        "Closed" => "Handed over", "Sold" when d != null && d.SalePrice == Paid(d) => "Ready for handover",
        "Sold" => "Awaiting payment", "Listed" => "Listed", "Prepared" => "Ready to list", _ => "Preparation"
    };
    private static object Row(Vehicle v, VehicleDeal? d) => new { v.Id, vehicle = $"{v.Year} {v.Make} {v.Model}", v.Chassis, v.Registration, v.Version,
        stage = Stage(v,d), askingPrice = d?.AskingPrice, buyer = d?.Buyer, number = d?.SaleNumber,
        balance = d?.SoldAt == null ? (decimal?)null : d.SalePrice - Paid(d) };
    private static void Record(AppDb db, HttpContext ctx, Vehicle v, string action, string note, string? status = null)
    {
        var actor = ctx.User.Identity!.Name!;
        db.Audit.Add(new AuditEvent { TenantId = db.CurrentTenant, EntityId = v.Id, Actor = actor, Action = action, Detail = note });
        if (status != null && status != v.Status)
        {
            db.History.Add(new StatusEvent { TenantId = db.CurrentTenant, VehicleId = v.Id, From = v.Status, To = status, Note = note, CreatedBy = actor });
            v.Status = status;
        }
        v.Version++;
    }

    public static void Map(RouteGroupBuilder api)
    {
        var group = api.MapGroup("/dealership").RequireAuthorization("DealRead");
        group.MapGet("", async (AppDb db) => {
            var deals = await db.VehicleDeals.AsNoTracking().Include(d => d.Receipts).ToDictionaryAsync(d => d.VehicleId);
            var vehicles = await Stock(db).AsNoTracking().OrderBy(v => v.Make).ThenBy(v => v.Model).ToListAsync();
            return Results.Ok(vehicles.Select(v => Row(v, deals.GetValueOrDefault(v.Id))));
        });
        group.MapGet("/{id:guid}", async (Guid id, AppDb db) => {
            var v = await Stock(db).AsNoTracking().Include(v => v.Costs).SingleOrDefaultAsync(v => v.Id == id);
            if (v == null) return Missing;
            var d = await db.VehicleDeals.AsNoTracking().Include(d => d.Receipts).SingleOrDefaultAsync(d => d.VehicleId == id);
            var history = await db.Audit.AsNoTracking().Where(e => e.EntityId == id).ToListAsync();
            return Results.Ok(new { row = Row(v,d), cost = Cost(v), acquisitionCost = v.AcquisitionCost, deal = d,
                paid = d == null ? 0 : Paid(d), history = history.OrderByDescending(e => e.CreatedAt).Select(e => new { e.Action,e.Detail,e.Actor,e.CreatedAt }) });
        });
        group.MapPost("/{id:guid}/prepare", async (Guid id, PreparationInput input, AppDb db, HttpContext ctx) => {
            var v = await Stock(db).SingleOrDefaultAsync(v => v.Id == id);
            if (v == null) return Missing;
            if (v.Version != input.Version || v.Status is not ("UnderAssessment" or "InRepair" or "ReadyForSale")) return Changed;
            if (!Rules.Text(input.Note,3,600) || input.Cost != 0 && !Rules.Money(input.Cost)) return Invalid("Record the preparation completed and any additional direct cost.");
            db.VehicleDeals.Add(new VehicleDeal { TenantId = db.CurrentTenant, VehicleId = id, Preparation = input.Note!.Trim() });
            if (input.Cost > 0) db.Costs.Add(new VehicleCost { TenantId = db.CurrentTenant, VehicleId = id, Category = "Preparation",
                Amount = input.Cost, Date = DateOnly.FromDateTime(DateTime.Today), Note = input.Note.Trim(), CreatedBy = ctx.User.Identity!.Name! });
            Record(db,ctx,v,"Preparation completed",$"{input.Note.Trim()} · Additional cost ZMW {input.Cost:0.00}","Prepared");
            await db.SaveChangesAsync(); return Results.NoContent();
        }).RequireAuthorization("DealSales");

        group.MapPost("/{id:guid}/listing", async (Guid id, ListingInput input, AppDb db, HttpContext ctx) => {
            var v = await Stock(db).SingleOrDefaultAsync(v => v.Id == id);
            if (v == null) return Missing;
            if (v.Version != input.Version || v.Status is not ("Prepared" or "Listed")) return Changed;
            if (!Rules.Text(input.Description,3,1000) || !Rules.Money(input.AskingPrice)) return Invalid("Enter the listing description and a positive asking price.");
            var d = await db.VehicleDeals.SingleAsync(d => d.VehicleId == id);
            d.Listing = input.Description!.Trim(); d.AskingPrice = input.AskingPrice;
            Record(db,ctx,v,v.Status == "Listed" ? "Listing revised" : "Vehicle listed",$"{d.Listing} · Asking ZMW {d.AskingPrice:0.00}","Listed");
            await db.SaveChangesAsync(); return Results.NoContent();
        }).RequireAuthorization("DealSales");

        group.MapPost("/{id:guid}/sale", async (Guid id, VehicleSaleInput input, AppDb db, HttpContext ctx) => {
            var v = await Stock(db).Include(v => v.Costs).SingleOrDefaultAsync(v => v.Id == id);
            if (v == null) return Missing;
            if (v.Version != input.Version || v.Status != "Listed") return Changed;
            if (!Rules.Text(input.Buyer,2,120) || !Rules.Money(input.Price)) return Invalid("Enter the buyer and the agreed sale price.");
            if (input.Price < Cost(v) && !ctx.User.IsInRole("Owner") && !ctx.User.IsInRole("Manager")) return Invalid("An owner or manager must record a sale below recorded cost.");
            var d = await db.VehicleDeals.SingleAsync(d => d.VehicleId == id);
            d.Buyer = input.Buyer!.Trim(); d.SalePrice = input.Price; d.SaleCost = Cost(v); d.SoldAt = DateTimeOffset.UtcNow;
            d.SaleNumber = "DV-" + d.Id.ToString("N").ToUpperInvariant();
            Record(db,ctx,v,"Vehicle sale recorded",$"{d.Buyer} · ZMW {d.SalePrice:0.00} · Recorded cost ZMW {d.SaleCost:0.00}","Sold");
            await db.SaveChangesAsync(); return Results.NoContent();
        }).RequireAuthorization("DealSales");

        group.MapPost("/{id:guid}/payments", async (Guid id, PaymentInput input, AppDb db, HttpContext ctx) => {
            var v = await Stock(db).SingleOrDefaultAsync(v => v.Id == id);
            if (v == null) return Missing;
            var d = await db.VehicleDeals.Include(d => d.Receipts).SingleOrDefaultAsync(d => d.VehicleId == id);
            if (d?.SoldAt == null) return Changed;
            if (!Rules.Money(input.Amount) || input.RequestId == Guid.Empty || !InventoryModule.PaymentMethod(input.Method,input.Reference) || input.Reference?.Length > 120)
                return Invalid("Enter a positive payment and a payment method. Electronic payments require a reference.");
            var reference = input.Reference?.Trim() ?? "";
            var prior = await db.DealReceipts.SingleOrDefaultAsync(r => r.RequestId == input.RequestId);
            if (prior != null) return prior.VehicleDealId == d.Id && prior.Amount == input.Amount && prior.Method == input.Method && prior.Reference == reference ? Results.NoContent() : Changed;
            if (v.Version != input.Version || v.Status != "Sold") return Changed;
            if (input.Amount > d.SalePrice - Paid(d)) return Invalid("The payment exceeds the outstanding balance.");
            db.DealReceipts.Add(new DealReceipt { TenantId = db.CurrentTenant, VehicleDealId = d.Id, RequestId = input.RequestId,
                Amount = input.Amount, Method = input.Method!, Reference = reference, Actor = ctx.User.Identity!.Name! });
            Record(db,ctx,v,"Dealership payment",$"ZMW {input.Amount:0.00} · {input.Method} {reference}");
            await db.SaveChangesAsync(); return Results.NoContent();
        }).RequireAuthorization("Finance");

        group.MapPost("/{id:guid}/handover", async (Guid id, CollectionInput input, AppDb db, HttpContext ctx) => {
            var v = await Stock(db).SingleOrDefaultAsync(v => v.Id == id);
            if (v == null) return Missing;
            if (v.Version != input.Version || v.Status != "Sold") return Changed;
            var d = await db.VehicleDeals.Include(d => d.Receipts).SingleAsync(d => d.VehicleId == id);
            if (Paid(d) != d.SalePrice) return Results.Conflict(new { error = "Settle the outstanding balance before handover." });
            if (!Rules.Text(input.Recipient,2,120)) return Invalid("Enter the name of the person receiving the vehicle.");
            d.Recipient = input.Recipient!.Trim(); d.HandoverAt = DateTimeOffset.UtcNow;
            Record(db,ctx,v,"Vehicle handed over",$"{d.SaleNumber} · Received by {d.Recipient}","Closed");
            await db.SaveChangesAsync(); return Results.NoContent();
        }).RequireAuthorization("DealSales");
    }
}
