using Globeweigh.Api.Auth;
using Globeweigh.Api.Data;
using Globeweigh.Api.Data.Entities;
using Globeweigh.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Globeweigh.Api.Controllers;

// Admin > Sage Link > Products: the mirrored Sage stock list and the mapping of each Evergreen
// product onto one Sage stock code (Services/SageStockMirror.cs). Same split as the customer
// mirror: admin with the JWT, the sidecar with X-Sidecar-Key; "Refresh from Sage" is a flag
// the sidecar picks up on its next poll.
[ApiController]
[Authorize]
[Route("api/sage")]
public class SageStockController : ControllerBase
{
    private readonly GbEvergreenContext _db;

    public SageStockController(GbEvergreenContext db) => _db = db;

    // GET /api/sage/product-mapping — every Evergreen product with its Sage stock code (or a
    // suggestion), the whole Sage stock list, and the stock sync state.
    [HttpGet("product-mapping")]
    public async Task<ActionResult> Mapping(CancellationToken ct = default)
    {
        var m = await SageStockMirror.BuildAsync(_db, ct);
        return Ok(new { sync = ToDto(await State(ct)), m.Products, m.Stock, m.Categories });
    }

    // PUT /api/sage/product-mapping { items: [{ productId, sageStockCode }] } — set or clear
    // (null/blank) the Sage stock code of those products. All or nothing.
    [HttpPut("product-mapping")]
    public async Task<ActionResult> SetMapping([FromBody] ProductMappingInput input, CancellationToken ct = default)
    {
        var changes = (input.Items ?? []).Select(i => (i.ProductId, i.SageStockCode)).ToList();
        if (changes.Count == 0) return Ok(new { changed = 0 });
        var (changed, error) = await SageStockMirror.SetAsync(_db, changes, ct);
        if (error != null) return BadRequest(new { message = error });
        return Ok(new { changed });
    }

    // PUT /api/sage/product-mapping/hidden { productIds, categoryIds, hidden } — hide those
    // products / whole categories from the mapping list, or (hidden: false) restore them.
    [HttpPut("product-mapping/hidden")]
    public async Task<ActionResult> SetHidden([FromBody] ProductMappingHiddenInput input, CancellationToken ct = default)
    {
        var changed = await SageStockMirror.SetHiddenAsync(
            _db, input.ProductIds ?? [], input.CategoryIds ?? [], input.Hidden, this.GetUserId(), ct);
        return Ok(new { changed });
    }

    // PUT /api/sage/product-mapping/category-order { categoryIds } — the order the categories
    // are listed in on the mapping grid, first to last.
    [HttpPut("product-mapping/category-order")]
    public async Task<ActionResult> SetCategoryOrder([FromBody] ProductMappingHiddenInput input, CancellationToken ct = default)
    {
        await SageStockMirror.SetCategoryOrderAsync(_db, input.CategoryIds ?? [], ct);
        return Ok(new { saved = true });
    }

    // POST /api/sage/sync/stock/refresh — ask the sidecar for a fresh read of the stock list.
    [HttpPost("sync/stock/refresh")]
    public async Task<ActionResult<SageSyncDto>> RequestRefresh(CancellationToken ct = default)
    {
        var state = await State(ct);
        state.RequestedUtc = DateTime.UtcNow;
        state.RequestedBy = User.FindFirst("name")?.Value;
        await _db.SaveChangesAsync(ct);
        return ToDto(state);
    }

    // PUT /api/sage/sidecar/stock — the whole stock list as the sidecar just read it.
    [AllowAnonymous]
    [SidecarKey]
    [RequestSizeLimit(64_000_000)]
    [HttpPut("sidecar/stock")]
    public async Task<ActionResult> PutStock([FromBody] SageStockMirror.Snapshot snap, CancellationToken ct = default)
    {
        if (snap.Stock.Count == 0)
            return BadRequest(new { message = "Snapshot has no stock records - refusing to empty the mirror." });

        var stock = await SageStockMirror.ReplaceAsync(_db, snap, ct);

        var state = await State(ct);
        var now = DateTime.UtcNow;
        state.LastRunUtc = now;
        state.LastSuccessUtc = now;
        state.LastError = null;
        state.RowCount = stock;
        state.DetailCount = 0;
        state.DurationMs = snap.ReadMs;
        state.Machine = snap.Machine is { Length: > 100 } m ? m[..100] : snap.Machine;
        state.RequestedUtc = null;
        state.RequestedBy = null;
        await _db.SaveChangesAsync(ct);

        return Ok(new { stock });
    }

    private async Task<SageSyncState> State(CancellationToken ct)
    {
        var state = await _db.Set<SageSyncState>().FirstOrDefaultAsync(s => s.Entity == SageSyncState.Stock, ct);
        if (state == null)
        {
            state = new SageSyncState { Entity = SageSyncState.Stock };
            _db.Add(state);
        }
        return state;
    }

    private static SageSyncDto ToDto(SageSyncState s) => new(
        s.Entity, Utc(s.LastRunUtc), Utc(s.LastSuccessUtc), s.LastError, s.RowCount, s.DetailCount,
        s.DurationMs, s.Machine, Utc(s.RequestedUtc), s.RequestedBy);

    private static DateTime? Utc(DateTime? d) => d == null ? null : DateTime.SpecifyKind(d.Value, DateTimeKind.Utc);
}

public class ProductMappingInput
{
    public List<ProductMappingItem>? Items { get; set; }
}

public class ProductMappingHiddenInput
{
    public List<int>? ProductIds { get; set; }
    public List<int>? CategoryIds { get; set; }
    public bool Hidden { get; set; }
}

public class ProductMappingItem
{
    public int ProductId { get; set; }
    public string? SageStockCode { get; set; }
}
