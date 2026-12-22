using Microsoft.EntityFrameworkCore;

namespace AutoHub;

public class DismantleJob
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string TenantId { get; set; } = "";
    public Guid VehicleId { get; set; }
    public string Status { get; set; } = "Draft";
    public decimal CostPool { get; set; }
    public int Version { get; set; } = 1;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? FinalisedAt { get; set; }
    public string CreatedBy { get; set; } = "";
    public List<Part> Parts { get; set; } = [];
}

public class Part
{
    public string BranchCode { get; set; } = "MAIN";
    public Guid Id { get; set; } = Guid.NewGuid();
    public string TenantId { get; set; } = "";
    public Guid DismantleJobId { get; set; }
    public Guid VehicleId { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string Category { get; set; } = "";
    public string Grade { get; set; } = "B";
    public string Location { get; set; } = "";
    public string Reference { get; set; } = "";
    public decimal EstimatedValue { get; set; }
    public decimal AskingPrice { get; set; }
    public decimal AllocatedCost { get; set; }
    public string Status { get; set; } = "Draft";
    public int Version { get; set; } = 1;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public string CreatedBy { get; set; } = "";
}

public class StockMovement
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string TenantId { get; set; } = "";
    public Guid PartId { get; set; }
    public Guid ReferenceId { get; set; }
    public string Kind { get; set; } = "";
    public int QuantityDelta { get; set; }
    public decimal Cost { get; set; }
    public string Note { get; set; } = "";
    public string CreatedBy { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public class Sale
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string TenantId { get; set; } = "";
    public string Number { get; set; } = "";
    public Guid RequestId { get; set; }
    public string RequestPayload { get; set; } = "";
    public string CustomerName { get; set; } = "";
    public string Phone { get; set; } = "";
    public string Status { get; set; } = "Completed";
    public decimal Total { get; set; }
    public decimal CostOfSales { get; set; }
    public int Version { get; set; } = 1;
    public string VoidReason { get; set; } = "";
    public Guid? VoidRequestId { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public string CreatedBy { get; set; } = "";
    public List<SaleLine> Lines { get; set; } = [];
    public List<SalePayment> Payments { get; set; } = [];
}

public class SaleLine
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string TenantId { get; set; } = "";
    public Guid SaleId { get; set; }
    public Guid PartId { get; set; }
    public Guid VehicleId { get; set; }
    public string PartCode { get; set; } = "";
    public string Description { get; set; } = "";
    public decimal Price { get; set; }
    public decimal Cost { get; set; }
}

public class SalePayment
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string TenantId { get; set; } = "";
    public Guid SaleId { get; set; }
    public Guid RequestId { get; set; }
    public string Direction { get; set; } = "Received";
    public decimal Amount { get; set; }
    public string Method { get; set; } = "";
    public string Reference { get; set; } = "";
    public string CreatedBy { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public class DocumentCounter
{
    public string TenantId { get; set; } = "";
    public int NextSale { get; set; } = 1;
    public int Version { get; set; } = 1;
}

public partial class AppDb
{
    public DbSet<DismantleJob> DismantleJobs => Set<DismantleJob>();
    public DbSet<Part> Parts => Set<Part>();
    public DbSet<StockMovement> StockMovements => Set<StockMovement>();
    public DbSet<Sale> Sales => Set<Sale>();
    public DbSet<SaleLine> SaleLines => Set<SaleLine>();
    public DbSet<SalePayment> SalePayments => Set<SalePayment>();
    public DbSet<DocumentCounter> DocumentCounters => Set<DocumentCounter>();
    private void ConfigureInventory(ModelBuilder model)
    {
        model.Entity<DismantleJob>().HasQueryFilter(x => x.TenantId == CurrentTenant);
        model.Entity<Part>().HasQueryFilter(x => x.TenantId == CurrentTenant);
        model.Entity<StockMovement>().HasQueryFilter(x => x.TenantId == CurrentTenant);
        model.Entity<Sale>().HasQueryFilter(x => x.TenantId == CurrentTenant);
        model.Entity<SaleLine>().HasQueryFilter(x => x.TenantId == CurrentTenant);
        model.Entity<SalePayment>().HasQueryFilter(x => x.TenantId == CurrentTenant);
        model.Entity<DocumentCounter>().HasQueryFilter(x => x.TenantId == CurrentTenant);
        model.Entity<DocumentCounter>().HasKey(x => x.TenantId);
        model.Entity<DismantleJob>().HasIndex(x => new { x.TenantId, x.VehicleId }).IsUnique();
        model.Entity<Part>().HasIndex(x => new { x.TenantId, x.Code }).IsUnique();
        model.Entity<Sale>().HasIndex(x => new { x.TenantId, x.Number }).IsUnique();
        model.Entity<Sale>().HasIndex(x => new { x.TenantId, x.RequestId }).IsUnique();
        model.Entity<SalePayment>().HasIndex(x => new { x.TenantId, x.RequestId }).IsUnique();
        model.Entity<DismantleJob>().Property(x => x.Version).IsConcurrencyToken();
        model.Entity<Part>().Property(x => x.Version).IsConcurrencyToken();
        model.Entity<Sale>().Property(x => x.Version).IsConcurrencyToken();
        model.Entity<DocumentCounter>().Property(x => x.Version).IsConcurrencyToken();
        model.Entity<DismantleJob>().HasOne<Vehicle>().WithMany().HasForeignKey(x => x.VehicleId).OnDelete(DeleteBehavior.Restrict);
        model.Entity<DismantleJob>().HasMany(x => x.Parts).WithOne().HasForeignKey(x => x.DismantleJobId).OnDelete(DeleteBehavior.Restrict);
        model.Entity<Part>().HasOne<Vehicle>().WithMany().HasForeignKey(x => x.VehicleId).OnDelete(DeleteBehavior.Restrict);
        model.Entity<StockMovement>().HasOne<Part>().WithMany().HasForeignKey(x => x.PartId).OnDelete(DeleteBehavior.Restrict);
        model.Entity<Sale>().HasMany(x => x.Lines).WithOne().HasForeignKey(x => x.SaleId).OnDelete(DeleteBehavior.Restrict);
        model.Entity<Sale>().HasMany(x => x.Payments).WithOne().HasForeignKey(x => x.SaleId).OnDelete(DeleteBehavior.Restrict);
        model.Entity<SaleLine>().HasOne<Part>().WithMany().HasForeignKey(x => x.PartId).OnDelete(DeleteBehavior.Restrict);
        foreach (var entity in model.Model.GetEntityTypes())
            foreach (var property in entity.GetProperties().Where(p => p.ClrType == typeof(decimal))) { property.SetPrecision(18); property.SetScale(2); }
    }
}

public record StartDismantleInput(Guid VehicleId, int Version, string? Note);
public record PartInput(string? Name, string? Category, string? Grade, string? Location, string? Reference, decimal EstimatedValue, decimal AskingPrice, int Version);
public record VersionNoteInput(int Version, string? Note);
public record PartEditInput(string? Location, decimal AskingPrice, string? Reference, int Version);
public record CartLineInput(Guid PartId, decimal Price, int Version);
public record SaleInput(Guid RequestId, string? CustomerName, string? Phone, List<CartLineInput>? Lines, decimal PaidAmount, string? Method, string? Reference, bool ConfirmBelowCost);
public record PaymentInput(Guid RequestId, decimal Amount, string? Method, string? Reference, int Version);
public record ReturnInput(Guid RequestId, string? Note, int Version);

public static class Allocation
{
    // Largest remainders keep the allocations exact to the cent, even for many low-value parts.
    public static void Apply(decimal costPool, List<Part> parts)
    {
        var total = parts.Sum(p => p.EstimatedValue);
        var cents = decimal.ToInt64(costPool * 100m);
        var weights = parts.Select(p => new { Part = p, Raw = cents * p.EstimatedValue / total }).ToList();
        foreach (var w in weights) w.Part.AllocatedCost = decimal.Floor(w.Raw) / 100m;
        var remaining = (int)(cents - weights.Sum(w => decimal.Floor(w.Raw)));
        foreach (var w in weights.OrderByDescending(w => w.Raw - decimal.Floor(w.Raw)).ThenBy(w => w.Part.Id).Take(remaining)) w.Part.AllocatedCost += .01m;
    }
}
