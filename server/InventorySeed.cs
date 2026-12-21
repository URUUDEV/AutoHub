using Microsoft.EntityFrameworkCore;

namespace AutoHub;

public static class InventorySeed
{
    public static async Task Run(AppDb db)
    {
        const string chassis = "DEMO-PARTS-DONOR-005";
        if (await db.Vehicles.IgnoreQueryFilters().AnyAsync(x => x.TenantId == "founding-demo" && x.Chassis == chassis)) return;
        var today = DateOnly.FromDateTime(DateTime.Today);
        var vehicle = new Vehicle { TenantId = "founding-demo", Make = "Nissan", Model = "Note", Year = 2013, Chassis = chassis, Supplier = "Synthetic demo donor", AcquisitionCost = 28000, AcquisitionDate = today.AddDays(-20), Route = "Dismantle", Status = "Dismantled", CreatedBy = "Demo setup" };
        var job = new DismantleJob { TenantId = vehicle.TenantId, VehicleId = vehicle.Id, CostPool = 28000, Status = "Finalised", FinalisedAt = DateTimeOffset.UtcNow, CreatedBy = "Demo setup" };
        var items = new[] { ("Engine", "Engine", 14000m, "A-01"), ("Gearbox", "Transmission", 7000m, "A-02"), ("Doors set", "Body", 6000m, "B-01"), ("Headlights pair", "Lighting", 2500m, "B-02"), ("Mirrors pair", "Body", 1500m, "B-03"), ("Seats set", "Interior", 4000m, "C-01"), ("Residual parts and shell", "Other", 5000m, "Yard-01") };
        foreach (var (name, category, estimate, location) in items)
        {
            var part = new Part { TenantId = vehicle.TenantId, VehicleId = vehicle.Id, DismantleJobId = job.Id, Name = name, Category = category, Grade = "B", Location = location, EstimatedValue = estimate, AskingPrice = estimate, Status = "Available", CreatedBy = "Demo setup" };
            part.Code = "AH-" + part.Id.ToString("N")[..10].ToUpperInvariant(); job.Parts.Add(part);
        }
        Allocation.Apply(28000, job.Parts);
        foreach (var part in job.Parts) db.StockMovements.Add(new StockMovement { TenantId = vehicle.TenantId, PartId = part.Id, ReferenceId = job.Id, Kind = "Recovered", QuantityDelta = 1, Cost = part.AllocatedCost, Note = "Synthetic opening inventory", CreatedBy = "Demo setup" });
        vehicle.History.Add(new StatusEvent { TenantId = vehicle.TenantId, To = "Dismantled", Note = "Synthetic donor with seven recovered parts", CreatedBy = "Demo setup" });
        db.Vehicles.Add(vehicle); db.DismantleJobs.Add(job); await db.SaveChangesAsync();
    }
}
