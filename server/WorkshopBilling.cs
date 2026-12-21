using Microsoft.EntityFrameworkCore;

namespace AutoHub;

public class WorkshopInvoice
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string TenantId { get; set; } = "";
    public Guid WorkshopJobId { get; set; }
    public string Number { get; set; } = "";
    public string Customer { get; set; } = "";
    public string Vehicle { get; set; } = "";
    public string Registration { get; set; } = "";
    public string Description { get; set; } = "";
    public decimal Total { get; set; }
    public DateTimeOffset IssuedAt { get; set; } = DateTimeOffset.UtcNow;
    public string IssuedBy { get; set; } = "";
    public string? CollectedBy { get; set; }
    public string? ReleasedBy { get; set; }
    public DateTimeOffset? CollectedAt { get; set; }
    public List<WorkshopPayment> Payments { get; set; } = [];
}

public class WorkshopPayment
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string TenantId { get; set; } = "";
    public Guid WorkshopInvoiceId { get; set; }
    public Guid RequestId { get; set; }
    public decimal Amount { get; set; }
    public string Method { get; set; } = "";
    public string Reference { get; set; } = "";
    public DateTimeOffset ReceivedAt { get; set; } = DateTimeOffset.UtcNow;
    public string ReceivedBy { get; set; } = "";
}

public partial class AppDb
{
    public DbSet<WorkshopInvoice> WorkshopInvoices => Set<WorkshopInvoice>();
    public DbSet<WorkshopPayment> WorkshopPayments => Set<WorkshopPayment>();
    private void ConfigureBilling(ModelBuilder model)
    {
        var invoice = model.Entity<WorkshopInvoice>();
        invoice.HasQueryFilter(x => x.TenantId == CurrentTenant);
        invoice.HasOne<WorkshopJob>().WithOne().HasForeignKey<WorkshopInvoice>(x => x.WorkshopJobId).OnDelete(DeleteBehavior.Restrict);
        invoice.HasIndex(x => new { x.TenantId, x.Number }).IsUnique();
        invoice.HasMany(x => x.Payments).WithOne().HasForeignKey(x => x.WorkshopInvoiceId).OnDelete(DeleteBehavior.Restrict);
        var payment = model.Entity<WorkshopPayment>();
        payment.HasQueryFilter(x => x.TenantId == CurrentTenant);
        payment.HasIndex(x => new { x.TenantId, x.RequestId }).IsUnique();
    }
}

public record InvoiceInput(int Version, decimal? Total, string? Description);
public record CollectionInput(int Version, string? Recipient);

public static class WorkshopBilling
{
    internal static decimal Paid(WorkshopInvoice invoice) => invoice.Payments.Sum(p => p.Amount);
    internal static string Stage(WorkshopInvoice invoice) => invoice.CollectedAt.HasValue ? "Collected"
        : Paid(invoice) == invoice.Total ? "Ready for collection" : "Awaiting payment";
    internal static object View(WorkshopInvoice invoice) => new {
        invoice.Number, invoice.Customer, invoice.Vehicle, invoice.Registration, invoice.Description, invoice.Total,
        paid = Paid(invoice), balance = invoice.Total - Paid(invoice), stage = Stage(invoice), invoice.IssuedAt, invoice.IssuedBy,
        payments = invoice.Payments.OrderBy(p => p.ReceivedAt).Select(p => new { p.Id, p.Amount, p.Method, p.Reference, p.ReceivedAt, p.ReceivedBy }),
        invoice.CollectedAt, invoice.CollectedBy, invoice.ReleasedBy
    };
    private static IResult Conflict(string error) => Results.Conflict(new { error });
    private static IResult Invalid(string error) => Results.BadRequest(new { error });

    public static void Map(RouteGroupBuilder group)
    {
        group.MapPost("/{id:guid}/invoice", async (Guid id, InvoiceInput input, AppDb db, HttpContext ctx) => {
            var job = await db.WorkshopJobs.SingleOrDefaultAsync(x => x.Id == id);
            if (job == null) return Results.NotFound();
            if (job.Status != "Completed" || job.Version != input.Version) return Conflict("Refresh the job. Only a completed, uninvoiced job can be billed.");
            if (input.Total == null || input.Total != 0 && !Rules.Money(input.Total.Value) || input.Total > job.Estimate || !Rules.Text(input.Description, 3, 1000))
                return Invalid("Enter a description and a total within the approved estimate, using at most two decimal places.");
            var invoice = new WorkshopInvoice { TenantId = db.CurrentTenant, WorkshopJobId = id, Customer = job.Customer,
                Vehicle = job.Vehicle, Registration = job.Registration, Description = input.Description!.Trim(), Total = input.Total.Value, IssuedBy = ctx.User.Identity!.Name! };
            invoice.Number = "WS-" + invoice.Id.ToString("N")[..12].ToUpperInvariant();
            db.WorkshopInvoices.Add(invoice);
            job.Version++; job.Status = "Invoiced";
            WorkshopModule.Log(db, ctx, job, "Invoice issued", $"{invoice.Number} · ZMW {invoice.Total:0.00}");
            await db.SaveChangesAsync(); return Results.Ok(View(invoice));
        }).RequireAuthorization("Finance");

        group.MapPost("/{id:guid}/payments", async (Guid id, PaymentInput input, AppDb db, HttpContext ctx) => {
            var job = await db.WorkshopJobs.SingleOrDefaultAsync(x => x.Id == id);
            if (job == null) return Results.NotFound();
            var invoice = await db.WorkshopInvoices.Include(x => x.Payments).SingleOrDefaultAsync(x => x.WorkshopJobId == id);
            if (invoice == null) return Conflict("Issue the invoice before recording a payment.");
            if (input.RequestId == Guid.Empty || !Rules.Money(input.Amount) || !InventoryModule.PaymentMethod(input.Method, input.Reference) || input.Reference?.Length > 120)
                return Invalid("Enter a positive payment and a valid method. Electronic payments require a reference.");
            var reference = input.Reference?.Trim() ?? "";
            var prior = await db.WorkshopPayments.SingleOrDefaultAsync(x => x.RequestId == input.RequestId);
            if (prior != null) return prior.WorkshopInvoiceId == invoice.Id && prior.Amount == input.Amount && prior.Method == input.Method && prior.Reference == reference
                ? Results.Ok(View(invoice)) : Conflict("That payment request was already used with different details.");
            if (job.Status != "Invoiced" || job.Version != input.Version) return Conflict("Refresh the invoice before recording a payment.");
            if (input.Amount > invoice.Total - Paid(invoice)) return Invalid("The payment exceeds the outstanding balance.");
            db.WorkshopPayments.Add(new WorkshopPayment { TenantId = db.CurrentTenant, WorkshopInvoiceId = invoice.Id, Amount = input.Amount,
                Method = input.Method!, RequestId = input.RequestId, Reference = reference, ReceivedBy = ctx.User.Identity!.Name! });
            job.Version++;
            WorkshopModule.Log(db, ctx, job, "Payment received", $"{invoice.Number} · ZMW {input.Amount:0.00} · {input.Method} {reference}");
            await db.SaveChangesAsync(); return Results.Ok(View(invoice));
        }).RequireAuthorization("Finance");

        group.MapPost("/{id:guid}/collection", async (Guid id, CollectionInput input, AppDb db, HttpContext ctx) => {
            var job = await db.WorkshopJobs.SingleOrDefaultAsync(x => x.Id == id);
            if (job == null) return Results.NotFound();
            var invoice = await db.WorkshopInvoices.Include(x => x.Payments).SingleOrDefaultAsync(x => x.WorkshopJobId == id);
            if (job.Version != input.Version || job.Status != "Invoiced" || invoice == null || invoice.CollectedAt.HasValue || Paid(invoice) != invoice.Total)
                return Conflict("Collection requires a settled invoice and a vehicle awaiting handover.");
            if (!Rules.Text(input.Recipient, 2, 120)) return Invalid("Enter the name of the person receiving the vehicle.");
            invoice.CollectedBy = input.Recipient!.Trim(); invoice.CollectedAt = DateTimeOffset.UtcNow; invoice.ReleasedBy = ctx.User.Identity!.Name!;
            job.Status = "Collected"; job.Version++;
            WorkshopModule.Log(db, ctx, job, "Vehicle collected", $"{job.Registration} · Received by {invoice.CollectedBy} · {invoice.Number}");
            await db.SaveChangesAsync(); return Results.Ok(View(invoice));
        }).RequireAuthorization("Workshop");
    }
}
