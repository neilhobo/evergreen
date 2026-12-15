using System.Text.Json;
using Globeweigh.Api.Auth;
using Globeweigh.Api.Data;
using Globeweigh.Api.Data.Entities;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Globeweigh.Api.Controllers;

/// <summary>A signed-in user's own grid layouts: the columns they have hidden on a grid (the cog
/// beside a grid's search box > Configure grid) and the widths they have dragged its columns to.
/// Always the caller's — there is no way to read or change another user's.</summary>
[ApiController]
[Authorize]
[Route("api/grid-layouts")]
public class GridLayoutsController : ControllerBase
{
    private readonly GbEvergreenContext _db;

    public GridLayoutsController(GbEvergreenContext db) => _db = db;

    // GET /api/grid-layouts/{key} — the caller's layout of that grid (empty = never set).
    [HttpGet("{key}")]
    public async Task<ActionResult<GridLayout>> Get(string key, CancellationToken ct = default)
    {
        var me = this.GetUserId();
        var row = await _db.Set<UserGridLayoutEntity>().AsNoTracking()
            .FirstOrDefaultAsync(l => l.UserId == me && l.GridKey == key, ct);
        return ToLayout(row);
    }

    // PUT /api/grid-layouts/{key} — save the caller's layout of that grid. Each half is saved
    // on its own (the column picker sends hidden, a column drag sends widths): one left out
    // (null) is kept as it is.
    [HttpPut("{key}")]
    public async Task<ActionResult<GridLayout>> Set(string key, [FromBody] GridLayout input, CancellationToken ct = default)
    {
        key = (key ?? "").Trim();
        if (key.Length == 0 || key.Length > 100) return BadRequest(new { message = "A grid name is required." });

        var me = this.GetUserId();
        var row = await _db.Set<UserGridLayoutEntity>().FirstOrDefaultAsync(l => l.UserId == me && l.GridKey == key, ct);
        if (row == null)
        {
            row = new UserGridLayoutEntity { UserId = me, GridKey = key };
            _db.Add(row);
        }
        // Column keys are code identifiers; anything else (or a silly number of them) is not ours.
        if (input.Hidden != null)
            row.HiddenColumns = string.Join(",", input.Hidden
                .Select(k => (k ?? "").Trim())
                .Where(k => IsKey(k) && !k.Contains(','))
                .Distinct()
                .Take(100));
        if (input.Widths != null)
        {
            var widths = input.Widths
                .Where(w => IsKey(w.Key) && w.Value is >= 10 and <= 4000)
                .Take(100)
                .ToDictionary(w => w.Key.Trim(), w => w.Value);
            row.ColumnWidths = widths.Count == 0 ? null : JsonSerializer.Serialize(widths);
        }
        row.DateChanged = DateTime.Now;
        await _db.SaveChangesAsync(ct);
        return ToLayout(row);
    }

    private static bool IsKey(string? k) => !string.IsNullOrWhiteSpace(k) && k.Length <= 60;

    private static GridLayout ToLayout(UserGridLayoutEntity? row)
    {
        var layout = new GridLayout { Hidden = new List<string>(), Widths = new Dictionary<string, int>() };
        if (row == null) return layout;
        layout.Hidden = row.HiddenColumns.Split(',', StringSplitOptions.RemoveEmptyEntries).ToList();
        if (!string.IsNullOrEmpty(row.ColumnWidths))
        {
            try { layout.Widths = JsonSerializer.Deserialize<Dictionary<string, int>>(row.ColumnWidths) ?? layout.Widths; }
            catch (JsonException) { /* unreadable: as if none were resized */ }
        }
        return layout;
    }
}

public class GridLayout
{
    public List<string>? Hidden { get; set; }
    public Dictionary<string, int>? Widths { get; set; }
}
