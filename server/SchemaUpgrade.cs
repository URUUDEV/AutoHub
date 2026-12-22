using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Storage;
using System.Text.RegularExpressions;

namespace AutoHub;

public static class SchemaUpgrade
{
    // Additive, versioned development upgrade. No old table or record is dropped or rewritten.
    // Introduce formal PostgreSQL migrations before an operational deployment.
    public static async Task Run(AppDb db)
    {
        await db.Database.EnsureCreatedAsync();
        await db.Database.OpenConnectionAsync();
        var names = new HashSet<string>();
        using (var command = db.Database.GetDbConnection().CreateCommand())
        {
            command.CommandText = "SELECT name FROM sqlite_master WHERE type IN ('table','index')";
            using var reader = await command.ExecuteReaderAsync();
            while (await reader.ReadAsync()) names.Add(reader.GetString(0));
        }
        using var transaction = await db.Database.BeginTransactionAsync();
        var script = db.GetService<IRelationalDatabaseCreator>().GenerateCreateScript();
        foreach (var sql in script.Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var match = Regex.Match(sql.Trim(), "^CREATE (?:UNIQUE )?(?:TABLE|INDEX) \"([^\"]+)\"");
            if (match.Success && !names.Contains(match.Groups[1].Value)) await db.Database.ExecuteSqlRawAsync(sql);
        }
        await db.Database.ExecuteSqlRawAsync("CREATE TABLE IF NOT EXISTS SchemaVersions (Version INTEGER PRIMARY KEY, AppliedAt TEXT NOT NULL)");
        await db.Database.ExecuteSqlRawAsync("INSERT OR IGNORE INTO SchemaVersions (Version, AppliedAt) VALUES (2, datetime('now'))");
        await db.Database.ExecuteSqlRawAsync("INSERT OR IGNORE INTO SchemaVersions (Version, AppliedAt) VALUES (3, datetime('now'))");
        await db.Database.ExecuteSqlRawAsync("INSERT OR IGNORE INTO SchemaVersions (Version, AppliedAt) VALUES (4, datetime('now'))");
        await db.Database.ExecuteSqlRawAsync("INSERT OR IGNORE INTO SchemaVersions (Version, AppliedAt) VALUES (5, datetime('now'))");
        foreach (var table in new[] { "Vehicles", "Parts" })
        {
            using var column = db.Database.GetDbConnection().CreateCommand();
            column.Transaction = transaction.GetDbTransaction();
            column.CommandText = $"SELECT COUNT(*) FROM pragma_table_info('{table}') WHERE name='BranchCode'";
            if (Convert.ToInt32(await column.ExecuteScalarAsync()) == 0)
            {
                column.CommandText = $"ALTER TABLE {table} ADD COLUMN BranchCode TEXT NOT NULL DEFAULT 'MAIN'";
                await column.ExecuteNonQueryAsync();
            }
        }
        await db.Database.ExecuteSqlRawAsync("INSERT OR IGNORE INTO SchemaVersions (Version, AppliedAt) VALUES (6, datetime('now'))");
        await transaction.CommitAsync();
    }
}
