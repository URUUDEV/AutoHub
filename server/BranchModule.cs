using Microsoft.EntityFrameworkCore;

namespace AutoHub;

public class Branch
{
    public string TenantId { get; set; } = "";
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
}
public class BranchTransfer
{
    public Guid Id { get; set; }
    public string TenantId { get; set; } = "";
    public string Kind { get; set; } = "";
    public Guid ItemId { get; set; }
    public string Item { get; set; } = "";
    public string Origin { get; set; } = "";
    public string Destination { get; set; } = "";
    public string PreviousStatus { get; set; } = "";
    public string Note { get; set; } = "";
    public string DispatchedBy { get; set; } = "";
    public DateTimeOffset DispatchedAt { get; set; } = DateTimeOffset.UtcNow;
    public string? ReceivedBy { get; set; }
    public DateTimeOffset? ReceivedAt { get; set; }
    public string? Bin { get; set; }
}
public partial class AppDb
{
    public DbSet<Branch> Branches => Set<Branch>();
    public DbSet<BranchTransfer> BranchTransfers => Set<BranchTransfer>();
    private void ConfigureBranches(ModelBuilder model)
    {
        model.Entity<Branch>().HasKey(b => new { b.TenantId,b.Code });
        model.Entity<Branch>().HasQueryFilter(b => b.TenantId == CurrentTenant);
        var transfer = model.Entity<BranchTransfer>();
        transfer.HasQueryFilter(t => t.TenantId == CurrentTenant);
        transfer.HasOne<Branch>().WithMany().HasForeignKey(t => new { t.TenantId,t.Origin }).OnDelete(DeleteBehavior.Restrict);
        transfer.HasOne<Branch>().WithMany().HasForeignKey(t => new { t.TenantId,t.Destination }).OnDelete(DeleteBehavior.Restrict);
        transfer.HasIndex(t => new { t.TenantId,t.Kind,t.ItemId }).IsUnique().HasFilter("\"ReceivedAt\" IS NULL");
    }
}
public record NewBranch(string? Name, string? Code);
public record Dispatch(Guid RequestId, string? Kind, Guid ItemId, string? Origin, string? Destination, int Version, string? Note);
public record Receive(string? Destination, string? Bin);
public static class BranchModule
{
    private static readonly string[] MovableVehicles = ["Acquired","UnderAssessment","InRepair","ReadyForSale","Prepared","Listed"];
    private static IResult Conflict => Results.Conflict(new { error = "This item or transfer changed. Refresh before continuing." });
    public static async Task Seed(AppDb db)
    {
        var tenants = await db.Users.IgnoreQueryFilters().Select(x => x.TenantId).Distinct().ToListAsync();
        foreach (var tenant in tenants)
            if (!await db.Branches.IgnoreQueryFilters().AnyAsync(b => b.TenantId == tenant && b.Code == "MAIN"))
                db.Branches.Add(new Branch { TenantId = tenant, Code = "MAIN", Name = "Main yard" });
        await db.SaveChangesAsync();
    }
    public static void Map(RouteGroupBuilder api)
    {
        var group = api.MapGroup("/branches").RequireAuthorization("Inventory");
        group.MapGet("", async (AppDb db) => {
            var branches = await db.Branches.OrderBy(b => b.Name).ToListAsync();
            var vehicles = await db.Vehicles.AsNoTracking().Where(v => MovableVehicles.Contains(v.Status) || v.Status == "InTransit" || v.Status == "Dismantling").ToListAsync();
            var parts = await db.Parts.AsNoTracking().Where(p => p.Status == "Available" || p.Status == "InTransit" || p.Status == "Draft").ToListAsync();
            var transfers = await db.BranchTransfers.AsNoTracking().ToListAsync();
            var stock = vehicles.Select(v => new { kind = "Vehicle", v.Id, name = $"{v.Year} {v.Make} {v.Model}", reference = v.Chassis, v.BranchCode, bin = "", v.Status, v.Version, movable = MovableVehicles.Contains(v.Status) })
                .Concat(parts.Select(p => new { kind = "Part", p.Id, name = p.Name, reference = p.Code, p.BranchCode, bin = p.Location, p.Status, p.Version, movable = p.Status == "Available" }));
            return Results.Ok(new { branches = branches.Select(b => new { b.Name,b.Code }), stock = stock.OrderBy(s => s.name), transfers = transfers.OrderByDescending(t => t.DispatchedAt) });
        });
        group.MapPost("", async (NewBranch input, AppDb db) => {
            var code = input.Code?.Trim().ToUpperInvariant();
            if (!Rules.Text(input.Name,2,80) || !Rules.Text(code,2,16) || !code!.All(c => char.IsAsciiLetterOrDigit(c) || c == '-'))
                return Results.BadRequest(new { error = "Enter a branch name and a 2–16 character code using letters, digits or hyphens." });
            db.Branches.Add(new Branch { TenantId = db.CurrentTenant, Code = code!, Name = input.Name!.Trim() });
            await db.SaveChangesAsync(); return Results.NoContent();
        }).RequireAuthorization("Manage");
        group.MapPost("/transfers", async (Dispatch input, AppDb db, HttpContext ctx) => {
            if (input.RequestId == Guid.Empty || input.Kind is not ("Vehicle" or "Part") || input.Origin == input.Destination || !Rules.Text(input.Note,3,400))
                return Results.BadRequest(new { error = "Select stock, a different destination and enter a dispatch note." });
            var prior = await db.BranchTransfers.SingleOrDefaultAsync(t => t.Id == input.RequestId);
            if (prior != null) return prior.Kind == input.Kind && prior.ItemId == input.ItemId && prior.Origin == input.Origin && prior.Destination == input.Destination && prior.Note == input.Note!.Trim() ? Results.NoContent() : Conflict;
            if (!await db.Branches.AnyAsync(b => b.Code == input.Destination)) return Results.NotFound(new {error="Destination branch not found."});
            var t = new BranchTransfer { Id=input.RequestId, TenantId=db.CurrentTenant, Kind=input.Kind!, ItemId=input.ItemId, Destination=input.Destination!, Note=input.Note!.Trim(), DispatchedBy=ctx.User.Identity!.Name! };
            if (input.Kind == "Vehicle")
            {
                var v = await db.Vehicles.SingleOrDefaultAsync(x => x.Id == input.ItemId);
                if (v == null) return Results.NotFound();
                if (v.Version != input.Version || v.BranchCode != input.Origin || !MovableVehicles.Contains(v.Status)) return Conflict;
                t.Item = $"{v.Make} {v.Model} · {v.Chassis}"; t.Origin = v.BranchCode; t.PreviousStatus = v.Status; v.Status = "InTransit"; v.Version++;
                VehicleEvent(db,v,t.PreviousStatus,v.Status,t,t.DispatchedBy);
            }
            else
            {
                var p = await db.Parts.SingleOrDefaultAsync(x => x.Id == input.ItemId);
                if (p == null) return Results.NotFound();
                if (p.Version != input.Version || p.BranchCode != input.Origin || p.Status != "Available") return Conflict;
                t.Item = $"{p.Name} · {p.Code}"; t.Origin = p.BranchCode; t.PreviousStatus = p.Status; p.Status = "InTransit"; p.Version++;
                PartEvent(db,p,t,"Branch dispatch",t.DispatchedBy);
            }
            db.BranchTransfers.Add(t); await db.SaveChangesAsync(); return Results.NoContent();
        });
        group.MapPost("/transfers/{id:guid}/receipt", async (Guid id, Receive input, AppDb db, HttpContext ctx) => {
            var t = await db.BranchTransfers.SingleOrDefaultAsync(x => x.Id == id);
            if (t == null) return Results.NotFound();
            if (t.Destination != input.Destination || (t.Kind == "Part" && !Rules.Text(input.Bin,1,80))) return Results.BadRequest(new { error = "Confirm the destination branch and enter the receiving shelf for a part." });
            var bin = t.Kind == "Part" ? input.Bin!.Trim() : null;
            if (t.ReceivedAt != null) return bin == t.Bin ? Results.NoContent() : Conflict;
            var actor = ctx.User.Identity!.Name!;
            if (t.Kind == "Vehicle")
            {
                var v = await db.Vehicles.SingleAsync(x => x.Id == t.ItemId);
                if (v.Status != "InTransit" || v.BranchCode != t.Origin) return Conflict;
                v.BranchCode=t.Destination; v.Status=t.PreviousStatus; v.Version++;
                VehicleEvent(db,v,"InTransit",v.Status,t,actor);
            }
            else
            {
                var p = await db.Parts.SingleAsync(x => x.Id == t.ItemId);
                if (p.Status != "InTransit" || p.BranchCode != t.Origin) return Conflict;
                p.BranchCode=t.Destination; p.Location=bin!; p.Status="Available"; p.Version++;
                PartEvent(db,p,t,"Branch receipt",actor);
            }
            t.ReceivedAt=DateTimeOffset.UtcNow; t.ReceivedBy=actor; t.Bin=bin;
            await db.SaveChangesAsync(); return Results.NoContent();
        });
    }
    private static void VehicleEvent(AppDb db, Vehicle v, string from, string to, BranchTransfer t, string actor) =>
        db.History.Add(new StatusEvent { TenantId=db.CurrentTenant,VehicleId=v.Id,From=from,To=to,Note=$"{t.Origin} → {t.Destination} · {t.Note}",CreatedBy=actor });
    private static void PartEvent(AppDb db, Part p, BranchTransfer t,string kind,string actor) =>
        db.StockMovements.Add(new StockMovement { TenantId=db.CurrentTenant, PartId=p.Id, ReferenceId=t.Id, Kind=kind, QuantityDelta=0, Cost=p.AllocatedCost, Note=$"{t.Origin} → {t.Destination} · {t.Note}", CreatedBy=actor });
}
