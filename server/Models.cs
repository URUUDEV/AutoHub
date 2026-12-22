using System.ComponentModel.DataAnnotations;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

namespace AutoHub;

public class Vehicle
{
    public string BranchCode { get; set; } = "MAIN";
    public Guid Id { get; set; } = Guid.NewGuid();
    public string TenantId { get; set; } = "";
    public string Make { get; set; } = "";
    public string Model { get; set; } = "";
    public int Year { get; set; }
    public string Chassis { get; set; } = "";
    public string Registration { get; set; } = "";
    public string Supplier { get; set; } = "";
    public string Route { get; set; } = "Undecided";
    public string Status { get; set; } = "PendingConfirmation";
    public decimal AcquisitionCost { get; set; }
    public DateOnly AcquisitionDate { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public string CreatedBy { get; set; } = "";
    public int Version { get; set; } = 1;
    public List<VehicleCost> Costs { get; set; } = [];
    public List<StatusEvent> History { get; set; } = [];
}

public class VehicleCost
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string TenantId { get; set; } = "";
    public Guid VehicleId { get; set; }
    public string Category { get; set; } = "";
    public decimal Amount { get; set; }
    public DateOnly Date { get; set; }
    public string Note { get; set; } = "";
    public string CreatedBy { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public class StatusEvent
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string TenantId { get; set; } = "";
    public Guid VehicleId { get; set; }
    public string From { get; set; } = "";
    public string To { get; set; } = "";
    public string Note { get; set; } = "";
    public string CreatedBy { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public class UserAccount
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string TenantId { get; set; } = "";
    public string Email { get; set; } = "";
    public string Name { get; set; } = "";
    public string Role { get; set; } = "Owner";
    public string PasswordHash { get; set; } = "";
}

public class AuditEvent
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string TenantId { get; set; } = "";
    public string Actor { get; set; } = "";
    public string Action { get; set; } = "";
    public Guid EntityId { get; set; }
    public string Detail { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public partial class AppDb(DbContextOptions<AppDb> options, IHttpContextAccessor accessor) : DbContext(options)
{
    public string CurrentTenant => accessor.HttpContext?.User.FindFirstValue("tenant") ?? "";
    public DbSet<Vehicle> Vehicles => Set<Vehicle>();
    public DbSet<VehicleCost> Costs => Set<VehicleCost>();
    public DbSet<StatusEvent> History => Set<StatusEvent>();
    public DbSet<UserAccount> Users => Set<UserAccount>();
    public DbSet<AuditEvent> Audit => Set<AuditEvent>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        ConfigureDealership(model);
        ConfigureBranches(model);
        ConfigureBilling(model);
        ConfigureWorkshop(model);
        ConfigureInventory(model);
        model.Entity<Vehicle>().HasQueryFilter(x => x.TenantId == CurrentTenant);
        model.Entity<VehicleCost>().HasQueryFilter(x => x.TenantId == CurrentTenant);
        model.Entity<StatusEvent>().HasQueryFilter(x => x.TenantId == CurrentTenant);
        model.Entity<UserAccount>().HasQueryFilter(x => x.TenantId == CurrentTenant);
        model.Entity<AuditEvent>().HasQueryFilter(x => x.TenantId == CurrentTenant);
        model.Entity<Vehicle>().HasIndex(x => new { x.TenantId, x.Chassis }).IsUnique();
        model.Entity<UserAccount>().HasIndex(x => x.Email).IsUnique();
        model.Entity<Vehicle>().Property(x => x.Version).IsConcurrencyToken();
        model.Entity<Vehicle>().Property(x => x.AcquisitionCost).HasPrecision(18, 2);
        model.Entity<VehicleCost>().Property(x => x.Amount).HasPrecision(18, 2);
        model.Entity<Vehicle>().HasMany(x => x.Costs).WithOne().HasForeignKey(x => x.VehicleId).OnDelete(DeleteBehavior.Restrict);
        model.Entity<Vehicle>().HasMany(x => x.History).WithOne().HasForeignKey(x => x.VehicleId).OnDelete(DeleteBehavior.Restrict);
    }
}

public record LoginInput(string? Email, string? Password);
public record VehicleInput(string? Make, string? Model, int Year, string? Chassis, string? Registration,
    string? Supplier, decimal AcquisitionCost, DateOnly AcquisitionDate, string? Route);
public record CostInput(string? Category, decimal Amount, DateOnly Date, string? Note, int Version);
public record TransitionInput(string? Status, string? Note, int Version);
public record RouteInput(string? Route, string? Note, int Version);

public static class Rules
{
    public static readonly string[] Routes = ["Undecided", "Dismantle", "RepairAndResell", "ResellAsIs"];
    public static readonly string[] Categories = ["Transport", "Paperwork", "Storage", "Repair", "Dismantling", "Other"];
    public static readonly Dictionary<string, string[]> Transitions = new()
    {
        ["PendingConfirmation"] = ["Acquired", "Cancelled"],
        ["Acquired"] = ["UnderAssessment"],
        ["UnderAssessment"] = ["InRepair", "Dismantling", "ReadyForSale"],
        ["InRepair"] = ["ReadyForSale"],
        // Finalisation requires parts/sales workflows implemented in the next milestones.
        ["Dismantling"] = [], ["ReadyForSale"] = [], ["Cancelled"] = [], ["Closed"] = []
    };
    public static bool Money(decimal value) => value > 0 && value <= 999_999_999.99m && decimal.Round(value, 2) == value;
    public static bool Date(DateOnly value) => value >= new DateOnly(2000, 1, 1) && value <= DateOnly.FromDateTime(DateTime.Today);
    public static bool Text(string? value, int min = 1, int max = 120) => value is not null && value.Trim().Length >= min && value.Trim().Length <= max;
    public static string NormalizeChassis(string value) => string.Concat(value.ToUpperInvariant().Where(c => !char.IsWhiteSpace(c)));
}
