using System.Security.Claims;
using System.Threading.RateLimiting;
using AutoHub;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);
if (!builder.Environment.IsDevelopment())
    throw new InvalidOperationException("This foundation build runs only in Development. Complete the production-readiness backlog before deployment.");

var dataPath = Path.GetFullPath(builder.Configuration["AUTOHUB_DATA_DIR"] ?? Path.Combine(builder.Environment.ContentRootPath, "data"));
Directory.CreateDirectory(dataPath);
builder.Services.AddDataProtection().PersistKeysToFileSystem(new DirectoryInfo(Path.Combine(dataPath, "keys")));
builder.Services.AddHttpContextAccessor();
builder.Services.AddDbContext<AppDb>(o => o.UseSqlite(new SqliteConnectionStringBuilder { DataSource = Path.Combine(dataPath, "autohub.db") }.ToString()));
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(o =>
{
    o.Cookie.Name = "autohub.session";
    o.Cookie.HttpOnly = true;
    o.Cookie.SameSite = SameSiteMode.Strict;
    o.ExpireTimeSpan = TimeSpan.FromHours(1);
    o.SlidingExpiration = true;
    o.Events.OnRedirectToLogin = c => { c.Response.StatusCode = 401; return Task.CompletedTask; };
    o.Events.OnRedirectToAccessDenied = c => { c.Response.StatusCode = 403; return Task.CompletedTask; };
});
builder.Services.AddAuthorization(o => {
    o.AddPolicy("WorkshopRead", p => p.RequireRole("Owner", "Manager", "Technician", "Finance"));
    o.AddPolicy("DealRead", p => p.RequireRole("Owner", "Manager", "Sales", "Finance"));
    o.AddPolicy("DealSales", p => p.RequireRole("Owner", "Manager", "Sales"));
    o.AddPolicy("Finance", p => p.RequireRole("Owner", "Manager", "Finance"));
    o.AddPolicy("Workshop", p => p.RequireRole("Owner", "Manager", "Technician"));
    o.AddPolicy("Manage", p => p.RequireRole("Owner", "Manager"));
    o.AddPolicy("Inventory", p => p.RequireRole("Owner", "Manager", "PartsClerk"));
    o.AddPolicy("Sell", p => p.RequireRole("Owner", "Manager", "PartsClerk", "Sales"));
});
builder.Services.AddAntiforgery(o => { o.HeaderName = "X-CSRF-TOKEN"; o.Cookie.Name = "autohub.csrf"; o.Cookie.SameSite = SameSiteMode.Strict; });
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = 429;
    o.AddPolicy("login", c => RateLimitPartition.GetFixedWindowLimiter(c.Connection.RemoteIpAddress?.ToString() ?? "local", _ => new FixedWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromMinutes(1) }));
});
var app = builder.Build();
using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<AppDb>();
    await SchemaUpgrade.Run(db);
    await Seed.Run(db);
    await InventorySeed.Run(db);
    await BranchModule.Seed(db);
}

app.Use(async (context, next) =>
{
    if (context.Connection.RemoteIpAddress is not null && !System.Net.IPAddress.IsLoopback(context.Connection.RemoteIpAddress))
    { context.Response.StatusCode = 403; await context.Response.WriteAsync("This development workspace accepts local connections only."); return; }
    context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    context.Response.Headers["Referrer-Policy"] = "same-origin";
    context.Response.Headers["Content-Security-Policy"] = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'";
    if (context.Request.Path.StartsWithSegments("/api")) context.Response.Headers.CacheControl = "no-store";
    try { await next(); }
    catch (DbUpdateConcurrencyException) { context.Response.StatusCode = 409; await context.Response.WriteAsJsonAsync(new { error = "This record changed. Reload it and try again." }); }
    catch (DbUpdateException ex) when (ex.InnerException is SqliteException { SqliteErrorCode: 19 })
    { context.Response.StatusCode = 409; await context.Response.WriteAsJsonAsync(new { error = "A record with that reference already exists. Refresh before retrying." }); }
    catch (Exception ex) when (ex is SqliteException { SqliteErrorCode: 5 or 6 } || ex.InnerException is SqliteException { SqliteErrorCode: 5 or 6 })
    { context.Response.StatusCode = 409; await context.Response.WriteAsJsonAsync(new { error = "Another transaction is being processed. Refresh and retry." }); }
});
app.UseStaticFiles();
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();
app.Use(async (context, next) =>
{
    if (context.Request.Path.StartsWithSegments("/api") && !HttpMethods.IsGet(context.Request.Method) && !HttpMethods.IsHead(context.Request.Method))
    {
        try { await context.RequestServices.GetRequiredService<IAntiforgery>().ValidateRequestAsync(context); }
        catch (AntiforgeryValidationException) { context.Response.StatusCode = 400; await context.Response.WriteAsJsonAsync(new { error = "Your session token expired. Reload and try again." }); return; }
    }
    await next();
});

app.MapGet("/api/session", (HttpContext context, IAntiforgery antiforgery) => Results.Ok(new {
    authenticated = context.User.Identity?.IsAuthenticated == true,
    csrfToken = antiforgery.GetAndStoreTokens(context).RequestToken,
    user = context.User.Identity?.IsAuthenticated == true ? new { name = context.User.Identity.Name, role = context.User.FindFirstValue(ClaimTypes.Role), tenant = context.User.FindFirstValue("tenant") } : null,
    demo = true
}));

app.MapPost("/api/login", async (LoginInput input, AppDb db, HttpContext context) =>
{
    if (!Rules.Text(input.Email, 3, 200) || !Rules.Text(input.Password, 1, 200)) return Results.BadRequest(new { error = "Enter your email and password." });
    var email = input.Email!.Trim().ToLowerInvariant();
    // Only login bypasses tenant filtering, to resolve the membership from credentials.
    var user = await db.Users.IgnoreQueryFilters().SingleOrDefaultAsync(x => x.Email == email);
    var hasher = new PasswordHasher<UserAccount>();
    if (user is null || hasher.VerifyHashedPassword(user, user.PasswordHash, input.Password!) == PasswordVerificationResult.Failed)
        return Results.Json(new { error = "Email or password is incorrect." }, statusCode: 401);
    var identity = new ClaimsIdentity(new[] { new Claim(ClaimTypes.NameIdentifier, user.Id.ToString()), new Claim(ClaimTypes.Name, user.Name), new Claim(ClaimTypes.Role, user.Role), new Claim("tenant", user.TenantId) }, CookieAuthenticationDefaults.AuthenticationScheme);
    await context.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, new ClaimsPrincipal(identity));
    return Results.Ok(new { user.Name, user.Role });
}).RequireRateLimiting("login");

app.MapPost("/api/logout", async (HttpContext context) => { await context.SignOutAsync(); return Results.NoContent(); }).RequireAuthorization();
var api = app.MapGroup("/api").RequireAuthorization();
InventoryModule.Map(api);
WorkshopModule.Map(api);
Dealership.Map(api);
BranchModule.Map(api);

api.MapGet("/vehicles", async (AppDb db) =>
{
    var vehicles = await db.Vehicles.Include(x => x.Costs).AsNoTracking().ToListAsync();
    return Results.Ok(vehicles.OrderByDescending(x => x.CreatedAt).Select(View));
});
api.MapGet("/vehicles/{id:guid}", async (Guid id, AppDb db) =>
{
    var vehicle = await db.Vehicles.Include(x => x.Costs).Include(x => x.History).AsNoTracking().SingleOrDefaultAsync(x => x.Id == id);
    return vehicle is null ? Results.NotFound(new { error = "Vehicle not found." }) : Results.Ok(Detail(vehicle));
});
api.MapGet("/summary", async (AppDb db) =>
{
    var vehicles = await db.Vehicles.Include(x => x.Costs).AsNoTracking().ToListAsync();
    var active = vehicles.Where(x => x.Status is not ("Cancelled" or "Closed" or "Sold" or "PendingConfirmation")).ToList();
    return Results.Ok(new { vehicles = vehicles.Count(x => x.Status != "Cancelled"), underAssessment = vehicles.Count(x => x.Status == "UnderAssessment"), inRepair = vehicles.Count(x => x.Status == "InRepair"), readyForSale = vehicles.Count(x => x.Status == "ReadyForSale"), recordedOwnedCost = active.Sum(x => x.AcquisitionCost + x.Costs.Sum(c => c.Amount)), pendingCommitments = vehicles.Where(x => x.Status == "PendingConfirmation").Sum(x => x.AcquisitionCost + x.Costs.Sum(c => c.Amount)) });
});
api.MapPost("/vehicles", async (VehicleInput input, AppDb db, HttpContext context) =>
{
    if (!Rules.Text(input.Make, 1, 60) || !Rules.Text(input.Model, 1, 60) || input.Year < 1960 || input.Year > DateTime.Today.Year + 1 ||
        !Rules.Text(input.Chassis, 6, 40) || !Rules.Text(input.Supplier, 1, 120) || !Rules.Money(input.AcquisitionCost) || !Rules.Date(input.AcquisitionDate) ||
        input.Registration?.Length > 40 || !Rules.Routes.Contains(input.Route ?? ""))
        return Results.BadRequest(new { error = "Check the vehicle details, acquisition date and positive amount with at most two decimal places." });
    var chassis = Rules.NormalizeChassis(input.Chassis!);
    if (chassis.Length < 6 || chassis.Any(c => !char.IsAsciiLetterOrDigit(c) && c != '-')) return Results.BadRequest(new { error = "Use at least six letters, numbers or hyphens for the chassis reference." });
    var actor = context.User.Identity!.Name!;
    var vehicle = new Vehicle { TenantId = db.CurrentTenant, Make = input.Make!.Trim(), Model = input.Model!.Trim(), Year = input.Year, Chassis = chassis,
        Supplier = input.Supplier!.Trim(), Registration = input.Registration?.Trim() ?? "", AcquisitionCost = input.AcquisitionCost,
        AcquisitionDate = input.AcquisitionDate, Route = input.Route!, CreatedBy = actor };
    vehicle.History.Add(new StatusEvent { TenantId = db.CurrentTenant, To = vehicle.Status, Note = "Vehicle record created", CreatedBy = actor });
    db.Vehicles.Add(vehicle);
    db.Audit.Add(new AuditEvent { TenantId = db.CurrentTenant, Actor = actor, Action = "VehicleCreated", EntityId = vehicle.Id, Detail = $"{vehicle.Make} {vehicle.Model}; acquisition cost {vehicle.AcquisitionCost:0.00}" });
    await db.SaveChangesAsync();
    return Results.Created($"/api/vehicles/{vehicle.Id}", Detail(vehicle));
}).RequireAuthorization("Manage");

api.MapPost("/vehicles/{id:guid}/costs", async (Guid id, CostInput input, AppDb db, HttpContext context) =>
{
    var vehicle = await db.Vehicles.Include(x => x.Costs).Include(x => x.History).SingleOrDefaultAsync(x => x.Id == id);
    if (vehicle is null) return Results.NotFound(new { error = "Vehicle not found." });
    if (vehicle.Status is "Closed" or "Cancelled" or "Sold") return Results.Conflict(new { error = "Costs cannot be added to this vehicle's current status." });
    if (await db.DismantleJobs.AnyAsync(x => x.VehicleId == id && x.Status == "Finalised")) return Results.Conflict(new { error = "The part allocation is finalised. Late-cost adjustments require a separate approved adjustment workflow." });
    if (vehicle.Version != input.Version) return Results.Conflict(new { error = "This record changed. Reload before adding a cost." });
    if (!Rules.Categories.Contains(input.Category ?? "") || !Rules.Money(input.Amount) || !Rules.Date(input.Date) || input.Date < vehicle.AcquisitionDate || !Rules.Text(input.Note, 3, 500))
        return Results.BadRequest(new { error = "Enter a valid category, positive amount, date on or after acquisition, and a note of 3–500 characters." });
    var actor = context.User.Identity!.Name!;
    vehicle.Costs.Add(new VehicleCost { TenantId = db.CurrentTenant, Category = input.Category!, Amount = input.Amount, Date = input.Date, Note = input.Note!.Trim(), CreatedBy = actor });
    db.Costs.Add(vehicle.Costs.Last());
    vehicle.Version++;
    db.Audit.Add(new AuditEvent { TenantId = db.CurrentTenant, Actor = actor, Action = "CostRecorded", EntityId = id, Detail = $"{input.Category}: {input.Amount:0.00}; {input.Note}" });
    await db.SaveChangesAsync();
    return Results.Ok(Detail(vehicle));
}).RequireAuthorization("Manage");

api.MapPost("/vehicles/{id:guid}/status", async (Guid id, TransitionInput input, AppDb db, HttpContext context) =>
{
    var vehicle = await db.Vehicles.Include(x => x.Costs).Include(x => x.History).SingleOrDefaultAsync(x => x.Id == id);
    if (vehicle is null) return Results.NotFound(new { error = "Vehicle not found." });
    if (vehicle.Version != input.Version) return Results.Conflict(new { error = "This record changed. Reload before changing status." });
    if (!Rules.Transitions.TryGetValue(vehicle.Status, out var allowed) || !allowed.Contains(input.Status ?? "") || !Rules.Text(input.Note, 3, 500))
        return Results.BadRequest(new { error = "Choose an allowed transition and enter a note of 3–500 characters." });
    if ((input.Status == "Dismantling" && vehicle.Route != "Dismantle") || (input.Status == "InRepair" && vehicle.Route != "RepairAndResell") ||
        (input.Status == "ReadyForSale" && vehicle.Route is "Undecided" or "Dismantle"))
        return Results.BadRequest(new { error = "Choose a compatible processing route before making this status change." });
    var actor = context.User.Identity!.Name!;
    vehicle.History.Add(new StatusEvent { TenantId = db.CurrentTenant, From = vehicle.Status, To = input.Status!, Note = input.Note!.Trim(), CreatedBy = actor });
    db.History.Add(vehicle.History.Last());
    db.Audit.Add(new AuditEvent { TenantId = db.CurrentTenant, Actor = actor, Action = "StatusChanged", EntityId = id, Detail = $"{vehicle.Status} → {input.Status}; {input.Note}" });
    vehicle.Status = input.Status!;
    vehicle.Version++;
    await db.SaveChangesAsync();
    return Results.Ok(Detail(vehicle));
}).RequireAuthorization("Manage");

api.MapPost("/vehicles/{id:guid}/route", async (Guid id, RouteInput input, AppDb db, HttpContext context) =>
{
    var vehicle = await db.Vehicles.Include(x => x.Costs).Include(x => x.History).SingleOrDefaultAsync(x => x.Id == id);
    if (vehicle is null) return Results.NotFound(new { error = "Vehicle not found." });
    if (vehicle.Version != input.Version) return Results.Conflict(new { error = "This record changed. Reload before choosing a route." });
    if (vehicle.Status is not ("PendingConfirmation" or "Acquired" or "UnderAssessment")) return Results.Conflict(new { error = "This vehicle has already started its processing route." });
    if (!Rules.Routes.Contains(input.Route ?? "") || !Rules.Text(input.Note, 3, 500)) return Results.BadRequest(new { error = "Choose a valid route and explain the decision." });
    var actor = context.User.Identity!.Name!;
    db.Audit.Add(new AuditEvent { TenantId = db.CurrentTenant, Actor = actor, Action = "RouteChosen", EntityId = id, Detail = $"{vehicle.Route} → {input.Route}; {input.Note}" });
    vehicle.Route = input.Route!;
    vehicle.Version++;
    await db.SaveChangesAsync();
    return Results.Ok(Detail(vehicle));
}).RequireAuthorization("Manage");

app.MapFallbackToFile("index.html");
app.Run();

static object View(Vehicle v) => new { v.Id, v.BranchCode, v.Make, v.Model, v.Year, v.Chassis, v.Registration, v.Supplier, v.Route, v.Status, v.AcquisitionCost, v.AcquisitionDate, v.Version,
    totalCost = v.AcquisitionCost + v.Costs.Sum(x => x.Amount), additionalCost = v.Costs.Sum(x => x.Amount) };
static object Detail(Vehicle v) => new { vehicle = View(v), costs = v.Costs.OrderByDescending(x => x.Date).Select(x => new { x.Id, x.Category, x.Amount, x.Date, x.Note, x.CreatedBy }),
    history = v.History.OrderByDescending(x => x.CreatedAt).Select(x => new { x.Id, x.From, x.To, x.Note, x.CreatedBy, x.CreatedAt }),
    nextStatuses = Rules.Transitions.GetValueOrDefault(v.Status, []).Where(x => x switch { "Dismantling" => v.Route == "Dismantle", "InRepair" => v.Route == "RepairAndResell", "ReadyForSale" => v.Route is "RepairAndResell" or "ResellAsIs", _ => true }) };
