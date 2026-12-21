using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace AutoHub;

public static class Seed
{
    public static async Task Run(AppDb db)
    {
        await db.Database.EnsureCreatedAsync();
        var hasher = new PasswordHasher<UserAccount>();
        foreach (var (email, name, tenant, role) in new[] {
            ("owner@autohub.local", "Demo owner", "founding-demo", "Owner"),
            ("clerk@autohub.local", "Demo parts clerk", "founding-demo", "Clerk"),
            ("partner@autohub.local", "Second business owner", "second-demo", "Owner"),
            ("stores@autohub.local", "Demo inventory clerk", "founding-demo", "PartsClerk"),
            ("finance@autohub.local", "Demo finance officer", "founding-demo", "Finance"),
            ("tech@autohub.local", "Demo technician", "founding-demo", "Technician"),
            ("sales@autohub.local", "Demo sales agent", "founding-demo", "Sales") })
        {
            if (await db.Users.IgnoreQueryFilters().AnyAsync(x => x.Email == email)) continue;
            var user = new UserAccount { Email = email, Name = name, TenantId = tenant, Role = role };
            user.PasswordHash = hasher.HashPassword(user, "DemoOnly-2026!");
            db.Users.Add(user);
        }
        await db.SaveChangesAsync();
        if (await db.Vehicles.IgnoreQueryFilters().AnyAsync()) return;
        var today = DateOnly.FromDateTime(DateTime.Today);
        foreach (var (make, model, year, chassis, amount, status, route, days) in new[] {
            ("Nissan", "Dualis", 2012, "DEMO-DUALIS-001", 27000m, "UnderAssessment", "Dismantle", 18),
            ("Toyota", "Corolla", 2015, "DEMO-COROLLA-002", 65000m, "InRepair", "RepairAndResell", 12),
            ("Honda", "Fit", 2014, "DEMO-FIT-003", 42000m, "ReadyForSale", "ResellAsIs", 7),
            ("Mazda", "Demio", 2013, "DEMO-DEMIO-004", 31000m, "PendingConfirmation", "Undecided", 2) })
        {
            var vehicle = new Vehicle { TenantId = "founding-demo", Make = make, Model = model, Year = year,
                Chassis = chassis, Supplier = "Sample salvage supplier", AcquisitionCost = amount,
                AcquisitionDate = today.AddDays(-days), Status = status, Route = route, CreatedBy = "Demo setup" };
            vehicle.History.Add(new StatusEvent { TenantId = vehicle.TenantId, To = status, Note = "Synthetic opening record for demonstration", CreatedBy = "Demo setup" });
            if (make == "Nissan") vehicle.Costs.Add(new VehicleCost { TenantId = vehicle.TenantId, Category = "Transport", Amount = 1000m, Date = today.AddDays(-17), Note = "Sample transport cost", CreatedBy = "Demo setup" });
            if (make == "Toyota") vehicle.Costs.Add(new VehicleCost { TenantId = vehicle.TenantId, Category = "Repair", Amount = 3500m, Date = today.AddDays(-8), Note = "Sample repair work", CreatedBy = "Demo setup" });
            db.Vehicles.Add(vehicle);
        }
        db.Vehicles.Add(new Vehicle { TenantId = "second-demo", Make = "Toyota", Model = "Vitz", Year = 2011,
            Chassis = "SECOND-TENANT-001", Supplier = "Sample supplier", AcquisitionCost = 39000m,
            AcquisitionDate = today, CreatedBy = "Demo setup" });
        await db.SaveChangesAsync();
    }
}
