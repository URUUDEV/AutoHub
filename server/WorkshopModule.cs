using Microsoft.EntityFrameworkCore;

namespace AutoHub;

public class WorkshopJob
{
    public Guid Id { get; set; }
    public string TenantId { get; set; } = "";
    public string Customer { get; set; } = "";
    public string Vehicle { get; set; } = "";
    public string Registration { get; set; } = "";
    public DateOnly BookingDate { get; set; }
    public TimeOnly BookingTime { get; set; }
    public string Concern { get; set; } = "";
    public string Findings { get; set; } = "";
    public string Work { get; set; } = "";
    public decimal Estimate { get; set; }
    public string Status { get; set; } = "Booked";
    public int Version { get; set; } = 1;
    public List<WorkshopPart> Parts { get; set; } = [];
}
public class WorkshopPart
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string TenantId { get; set; } = "";
    public Guid WorkshopJobId { get; set; }
    public Guid PartId { get; set; }
    public string Name { get; set; } = "";
    public string Code { get; set; } = "";
    public DateTimeOffset? IssuedAt { get; set; }
    public decimal IssueCost { get; set; }
}
public partial class AppDb
{
    public DbSet<WorkshopJob> WorkshopJobs => Set<WorkshopJob>();
    public DbSet<WorkshopPart> WorkshopParts => Set<WorkshopPart>();
    private void ConfigureWorkshop(ModelBuilder model)
    {
        model.Entity<WorkshopJob>().HasQueryFilter(j => j.TenantId == CurrentTenant);
        model.Entity<WorkshopPart>().HasQueryFilter(p => p.TenantId == CurrentTenant);
        model.Entity<WorkshopJob>().Property(j => j.Version).IsConcurrencyToken();
        model.Entity<WorkshopJob>().HasMany(j => j.Parts).WithOne().HasForeignKey(p => p.WorkshopJobId).OnDelete(DeleteBehavior.Restrict);
        model.Entity<WorkshopPart>().HasOne<Part>().WithMany().HasForeignKey(p => p.PartId).OnDelete(DeleteBehavior.Restrict);
        model.Entity<WorkshopPart>().HasIndex(p => new { p.WorkshopJobId, p.PartId }).IsUnique();
    }
}

public record Booking(Guid Id, string Customer, string Vehicle, string Registration, DateOnly BookingDate, TimeOnly BookingTime, string Concern);
public record Inspection(int Version, string Findings, string Work, decimal Estimate, List<Guid>? PartIds);
public record CustomerDecision(int Version, string Decision, string Name, string Method, string Reference);
public record IssuePart(int Version, Guid PartId, int PartVersion);

public static class WorkshopModule
{
    
        private static IResult Missing => Results.NotFound(new { error = "Workshop booking not found." });
        private static IResult Changed => Results.Conflict(new { error = "The job or selected stock changed. Refresh the job before continuing." });
    internal static void Log(AppDb db, HttpContext ctx, WorkshopJob job, string action, string detail) =>
        db.Audit.Add(new AuditEvent { TenantId = db.CurrentTenant, EntityId = job.Id, Actor = ctx.User.Identity!.Name!, Action = action, Detail = detail });

    public static void Map(RouteGroupBuilder api)
    {
        var read = api.MapGroup("/workshop").RequireAuthorization("WorkshopRead");
        var group = read.MapGroup("").RequireAuthorization("Workshop");
        WorkshopBilling.Map(read);
        read.MapGet("", async (AppDb db) => {
            var jobs = await db.WorkshopJobs.AsNoTracking().OrderBy(j => j.BookingDate).ThenBy(j => j.BookingTime).ToListAsync();
            var invoices = await db.WorkshopInvoices.AsNoTracking().Include(i => i.Payments).ToDictionaryAsync(i => i.WorkshopJobId);
            return Results.Ok(jobs.Select(j => {
                var invoice = invoices.GetValueOrDefault(j.Id);
                return new { j.Id, j.Customer, j.Vehicle, j.Registration, j.BookingDate, j.BookingTime, j.Status,
                    stage = invoice == null ? j.Status : WorkshopBilling.Stage(invoice), number = invoice?.Number,
                    balance = invoice == null ? (decimal?)null : invoice.Total - WorkshopBilling.Paid(invoice) };
            }));
        });
        read.MapGet("/{id:guid}", async (Guid id, AppDb db) => {
            var job = await db.WorkshopJobs.AsNoTracking().Include(j => j.Parts).SingleOrDefaultAsync(j => j.Id == id);
            if (job == null) return Missing;
            var history = await db.Audit.Where(e => e.EntityId == id).AsNoTracking().ToListAsync();
            var invoice = await db.WorkshopInvoices.AsNoTracking().Include(x => x.Payments).SingleOrDefaultAsync(x => x.WorkshopJobId == id);
            return Results.Ok(new { job, invoice = invoice == null ? null : WorkshopBilling.View(invoice), history = history.OrderBy(e => e.CreatedAt).Select(e => new { e.Actor, e.Action, e.Detail, e.CreatedAt }) });
        });
        group.MapPost("", async (Booking input, AppDb db, HttpContext ctx) => {
            if (input.Id == Guid.Empty || !Rules.Text(input.Customer) || !Rules.Text(input.Vehicle) || !Rules.Text(input.Registration, 1, 40)
                || !Rules.Text(input.Concern, 3, 500) || input.BookingDate.Year is < 2000 or > 2100)
                return Results.BadRequest(new { error = "Enter the customer, vehicle, registration, appointment and reason for the booking." });
            var job = new WorkshopJob { Id = input.Id, TenantId = db.CurrentTenant, Customer = input.Customer.Trim(), Vehicle = input.Vehicle.Trim(),
                Registration = input.Registration.Trim().ToUpperInvariant(), BookingDate = input.BookingDate, BookingTime = input.BookingTime, Concern = input.Concern.Trim() };
            var existing = await db.WorkshopJobs.SingleOrDefaultAsync(j => j.Id == input.Id);
            if (existing != null) return existing.TenantId == db.CurrentTenant && existing.Customer == job.Customer && existing.Vehicle == job.Vehicle
                && existing.Registration == job.Registration && existing.BookingDate == job.BookingDate && existing.BookingTime == job.BookingTime && existing.Concern == job.Concern
                ? Results.Ok(new { job.Id }) : Changed;
            db.WorkshopJobs.Add(job);
            Log(db, ctx, job, "Booked", job.Concern);
            await db.SaveChangesAsync();
            return Results.Created($"/api/workshop/{job.Id}", new { job.Id });
        });
        group.MapPost("/{id:guid}/inspection", async (Guid id, Inspection input, AppDb db, HttpContext ctx) => {
            var job = await db.WorkshopJobs.Include(j => j.Parts).SingleOrDefaultAsync(j => j.Id == id);
            if (job == null) return Missing;
            if (job.Version != input.Version || job.Status is not ("Booked" or "Awaiting approval" or "Approved" or "Declined")) return Changed;
            var ids = input.PartIds ?? [];
            if (!Rules.Text(input.Findings, 3, 1000) || !Rules.Text(input.Work, 3, 1000) || (input.Estimate != 0 && !Rules.Money(input.Estimate))
                || ids.Count > 50 || ids.Distinct().Count() != ids.Count)
                return Results.BadRequest(new { error = "Enter findings, proposed work, a valid estimate and distinct parts." });
            var parts = await db.Parts.Where(p => ids.Contains(p.Id) && p.Status == "Available").ToListAsync();
            if (parts.Count != ids.Count) return Changed;
            db.WorkshopParts.RemoveRange(job.Parts.Where(p => !ids.Contains(p.PartId)));
            foreach (var part in parts.Where(p => !job.Parts.Any(line => line.PartId == p.Id)))
                db.WorkshopParts.Add(new WorkshopPart { TenantId = db.CurrentTenant, WorkshopJobId = id, PartId = part.Id, Code = part.Code, Name = part.Name });
            job.Findings = input.Findings.Trim(); job.Work = input.Work.Trim(); job.Estimate = input.Estimate;
            job.Status = "Awaiting approval"; job.Version++;
            Log(db, ctx, job, "Inspection submitted", $"{job.Findings} | {job.Work} | Estimate ZMW {job.Estimate:0.00} | Parts: {string.Join(", ", parts.Select(p => p.Code))}");
            await db.SaveChangesAsync(); return Results.NoContent();
        });
        group.MapPost("/{id:guid}/approval", async (Guid id, CustomerDecision input, AppDb db, HttpContext ctx) => {
            var job = await db.WorkshopJobs.SingleOrDefaultAsync(j => j.Id == id);
            if (job == null) return Missing;
            if (job.Status != "Awaiting approval" || job.Version != input.Version) return Changed;
            if (input.Decision is not ("Approved" or "Declined") || input.Method is not ("Phone" or "In person" or "Written")
                || !Rules.Text(input.Name) || !Rules.Text(input.Reference, 3, 300))
                return Results.BadRequest(new { error = "Record the customer's decision, name, contact method and confirmation note." });
            job.Status = input.Decision; job.Version++;
            Log(db, ctx, job, job.Status, $"{input.Name.Trim()} · {input.Method} · {input.Reference.Trim()} · Estimate ZMW {job.Estimate:0.00}");
            await db.SaveChangesAsync(); return Results.NoContent();
        });
        group.MapPost("/{id:guid}/issue", async (Guid id, IssuePart input, AppDb db, HttpContext ctx) => {
            var job = await db.WorkshopJobs.Include(j => j.Parts).SingleOrDefaultAsync(j => j.Id == id);
            if (job == null) return Missing;
            var line = job.Parts.SingleOrDefault(p => p.PartId == input.PartId);
            if (job.Version != input.Version || job.Status is not ("Approved" or "In progress") || line == null || line.IssuedAt != null) return Changed;
            var part = await db.Parts.SingleOrDefaultAsync(p => p.Id == input.PartId);
            if (part == null || part.Status != "Available" || part.Version != input.PartVersion) return Changed;
            line.IssuedAt = DateTimeOffset.UtcNow; line.IssueCost = part.AllocatedCost;
            part.Status = "Issued"; part.Version++;
            job.Status = "In progress"; job.Version++;
            var note = $"Workshop · {job.Registration} · {job.Id}";
            db.StockMovements.Add(new StockMovement { TenantId = db.CurrentTenant, PartId = part.Id, ReferenceId = id, Kind = "Workshop issue",
                QuantityDelta = -1, Cost = line.IssueCost, Note = note, CreatedBy = ctx.User.Identity!.Name! });
            Log(db, ctx, job, "Part issued", $"{line.Code} · {line.Name} · ZMW {line.IssueCost:0.00}");
            await db.SaveChangesAsync(); return Results.NoContent();
        });
        group.MapPost("/{id:guid}/complete", async (Guid id, VersionNoteInput input, AppDb db, HttpContext ctx) => {
            var job = await db.WorkshopJobs.SingleOrDefaultAsync(j => j.Id == id);
            if (job == null) return Missing;
            if (job.Version != input.Version || job.Status is not ("Approved" or "In progress")) return Changed;
            if (!Rules.Text(input.Note, 3, 500)) return Results.BadRequest(new { error = "Describe the completed work and any unused approved parts." });
            job.Status = "Completed"; job.Version++;
            Log(db, ctx, job, "Completed", input.Note!.Trim());
            await db.SaveChangesAsync(); return Results.NoContent();
        });
    }
}
