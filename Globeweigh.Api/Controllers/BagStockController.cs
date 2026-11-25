using Globeweigh.Api.Auth;
using Globeweigh.Api.Data;
using Globeweigh.Api.Data.Entities;
using Globeweigh.Api.Data.ReadModels;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Globeweigh.Api.Controllers;

// Bag stock — a count of EMPTY bags per finished product (Stock > Bags view).
//
// The count is DERIVED, never stored. Pallets are pushed into dbo.CodicoPallet by a 3rd
// party's direct SQL INSERT, so there is no code path to hang a "bags -UPP" write on;
// instead, for each product:
//
//   bags = latest made-current bag take's counted figure
//        + bags received since that take
//        - pallets made since that take x the product's UPP
//
// A product that has never been counted and never had a delivery is "not tracked" (null):
// production does not drive it negative from day one. Tracking starts at its first applied
// entry; with no take yet, that is its first delivery, starting from zero.
// The count may go negative — production is never blocked — which means a delivery was
// not entered or a count is due.
// UPP is read live from the product, so editing a UPP re-prices the pallets made since
// the last take; the next bag take resets it either way.
[ApiController]
[Authorize]
[Route("api/stock/bags")]
public class BagStockController : ControllerBase
{
    private readonly GbEvergreenContext _db;

    public BagStockController(GbEvergreenContext db) => _db = db;

    private sealed class BagState
    {
        public required Product Product { get; init; }
        // False when another product with the same Evergreen code comes first: pallets
        // carry a code, not a product id, so production lands on one product per code
        // (the same first-match rule the stock grids use).
        public bool OwnsCode { get; set; }
        public DateTime? Since { get; set; } // null = not tracked
        public int Base { get; set; }
        public int Received { get; set; }
        public int PalletsMade { get; set; }
        public int? Bags => Since == null ? null : Base + Received - PalletsMade * Product.Upp;
    }

    // Real produced pallets only: the zero-weight placeholder pallets a pallet stock take
    // ("ST…") or a manual correction ("MA…") creates were never made on the line.
    private IQueryable<CodicoPalletEntity> ProducedPallets() =>
        _db.Set<CodicoPalletEntity>().AsNoTracking()
            .Where(p => p.Code13 != null && p.DateCreated != null
                && !(p.IsManual && (p.UniqueCode.StartsWith("ST") || p.UniqueCode.StartsWith("MA"))));

    // Every finished product that carries stock, with its derived bag count.
    private async Task<List<BagState>> BagStatesAsync(CancellationToken ct)
    {
        var finishedTypes = await _db.Set<ProductTypeRef>().AsNoTracking()
            .Where(t => t.TypeDescription == "Finished Product")
            .Select(t => t.Id)
            .ToListAsync(ct);
        var products = await _db.Set<Product>().AsNoTracking()
            .Where(p => p.DateDeleted == null && finishedTypes.Contains(p.ProductTypeId)
                && p.SoldBy != ProductSoldBy.CubicMeter)
            .OrderBy(p => p.Id)
            .ToListAsync(ct);

        var states = products.Select(p => new BagState { Product = p }).ToList();
        foreach (var g in states.Where(s => s.Product.Gtin13 != null).GroupBy(s => s.Product.Gtin13!))
            g.First().OwnsCode = true;

        var applied = await (
            from e in _db.Set<BagStockEntry>().AsNoTracking()
            where e.DateDeleted == null && e.DateApplied != null
            join i in _db.Set<BagStockEntryItem>().AsNoTracking() on e.Id equals i.BagStockEntryId
            select new { e.Id, e.EntryType, Applied = e.DateApplied!.Value, i.ProductId, i.Quantity }
        ).ToListAsync(ct);
        var byProduct = applied.GroupBy(a => a.ProductId).ToDictionary(g => g.Key, g => g.ToList());

        foreach (var s in states)
        {
            if (!byProduct.TryGetValue(s.Product.Id, out var rows)) continue;
            var take = rows.Where(r => r.EntryType == BagStockEntry.Take)
                .OrderByDescending(r => r.Applied).ThenByDescending(r => r.Id)
                .FirstOrDefault();
            var deliveries = rows.Where(r => r.EntryType == BagStockEntry.Received).ToList();
            if (take != null)
            {
                s.Since = take.Applied;
                s.Base = take.Quantity;
                s.Received = deliveries.Where(r => r.Applied > take.Applied).Sum(r => r.Quantity);
            }
            else
            {
                s.Since = deliveries.Min(r => r.Applied);
                s.Received = deliveries.Sum(r => r.Quantity);
            }
        }

        // Pallets made since each product's starting point. Products counted on the same
        // take share a starting point, so this is a handful of grouped queries.
        foreach (var g in states.Where(s => s.Since != null && s.OwnsCode).GroupBy(s => s.Since!.Value))
        {
            var since = g.Key;
            var codes = g.Select(s => s.Product.Gtin13!).ToList();
            var made = await ProducedPallets()
                .Where(p => codes.Contains(p.Code13!) && p.DateCreated > since)
                .GroupBy(p => p.Code13!)
                .Select(x => new { Code13 = x.Key, Count = x.Count() })
                .ToDictionaryAsync(x => x.Code13, x => x.Count, ct);
            foreach (var s in g)
                s.PalletsMade = made.GetValueOrDefault(s.Product.Gtin13!);
        }
        return states;
    }

    // GET /api/stock/bags/summary — every finished product with its bag count
    // (null = never counted, no delivery entered).
    [HttpGet("summary")]
    public async Task<ActionResult<IEnumerable<BagSummaryDto>>> Summary(CancellationToken ct = default)
    {
        var states = await BagStatesAsync(ct);
        var catIds = states.Select(s => s.Product.CategoryId).Distinct().ToList();
        var catNames = await _db.Set<ReferenceDataItem>().AsNoTracking()
            .Where(r => catIds.Contains(r.Id))
            .ToDictionaryAsync(r => r.Id, r => r.DisplayName, ct);
        return states
            .Select(s => new BagSummaryDto
            {
                ProductId = s.Product.Id,
                Gtin = s.Product.Gtin,
                Description = s.Product.Description,
                Size = s.Product.Size,
                Upp = s.Product.Upp,
                CategoryId = s.Product.CategoryId,
                Category = catNames.GetValueOrDefault(s.Product.CategoryId),
                BagCount = s.Bags,
            })
            .OrderBy(r => r.CategoryId)
            .ThenBy(r => r.Description)
            .ThenBy(r => r.Size)
            .ToList();
    }

    // GET /api/stock/bags/history — bag movements, newest first, in the same shape as the
    // pallet stock history: production (bags used, per product per day), deliveries, and
    // the corrections made by bag takes. Optional whole-day from/to range.
    [HttpGet("history")]
    public async Task<ActionResult<IEnumerable<StockMovementDto>>> History(
        [FromQuery] DateTime? from = null,
        [FromQuery] DateTime? to = null,
        CancellationToken ct = default)
    {
        var f = from?.Date;
        var t2 = to?.Date.AddDays(1);
        var states = await BagStatesAsync(ct);
        var byId = states.ToDictionary(s => s.Product.Id);
        var list = new List<StockMovementDto>();

        // Deliveries and take corrections.
        var entries = await (
            from e in _db.Set<BagStockEntry>().AsNoTracking()
            where e.DateDeleted == null && e.DateApplied != null
                && (f == null || e.DateApplied >= f) && (t2 == null || e.DateApplied < t2)
            join i in _db.Set<BagStockEntryItem>().AsNoTracking() on e.Id equals i.BagStockEntryId
            orderby e.DateApplied descending, i.Id descending
            select new { e.Id, e.EntryType, e.DateApplied, ItemId = i.Id, i.ProductId, i.Quantity, i.SystemQuantity }
        ).Take(300).ToListAsync(ct);
        foreach (var e in entries)
        {
            var pr = byId.GetValueOrDefault(e.ProductId)?.Product;
            var isTake = e.EntryType == BagStockEntry.Take;
            var change = isTake ? e.Quantity - (e.SystemQuantity ?? 0) : e.Quantity;
            if (isTake && change == 0) continue; // the count agreed — nothing moved
            list.Add(new StockMovementDto
            {
                Id = $"b{e.ItemId}",
                Date = e.DateApplied,
                Type = isTake ? "Bag Take" : "Bags In",
                ProductId = e.ProductId,
                Description = pr?.Description ?? $"#{e.ProductId}",
                Size = pr?.Size,
                Reference = $"B{e.Id}",
                Qty = Math.Abs(change),
                Direction = change >= 0 ? 1 : -1,
            });
        }

        // Notes — free text a user added to the history; Reference carries who wrote it.
        var notes = await (
            from n in _db.Set<BagStockNote>().AsNoTracking()
            where n.DateDeleted == null
                && (f == null || n.DateCreated >= f) && (t2 == null || n.DateCreated < t2)
            join u in _db.Set<GlobeweighUser>().AsNoTracking() on n.CreatedById equals (int?)u.Id into uj
            from u in uj.DefaultIfEmpty()
            orderby n.DateCreated descending, n.Id descending
            select new { n.Id, n.Note, n.ProductId, n.DateCreated, By = u != null ? (u.FirstName + " " + u.Surname) : null }
        ).Take(200).ToListAsync(ct);
        foreach (var n in notes)
        {
            var pr = n.ProductId != null ? byId.GetValueOrDefault(n.ProductId.Value)?.Product : null;
            list.Add(new StockMovementDto
            {
                Id = $"n{n.Id}",
                Date = n.DateCreated,
                Type = "Note",
                ProductId = n.ProductId,
                Description = pr?.Description,
                Size = pr?.Size,
                Reference = n.By?.Trim() ?? "",
                Note = n.Note,
            });
        }

        // Production: only pallets that actually came off a tracked count (made after the
        // product's first applied entry), one row per product per day.
        var firstApplied = (await (
                from e in _db.Set<BagStockEntry>().AsNoTracking()
                where e.DateDeleted == null && e.DateApplied != null
                join i in _db.Set<BagStockEntryItem>().AsNoTracking() on e.Id equals i.BagStockEntryId
                group e by i.ProductId into g
                select new { ProductId = g.Key, First = g.Min(x => x.DateApplied) }
            ).ToListAsync(ct))
            .ToDictionary(x => x.ProductId, x => x.First!.Value);
        var tracked = states
            .Where(s => s.OwnsCode && firstApplied.ContainsKey(s.Product.Id))
            .ToDictionary(s => s.Product.Gtin13!);
        if (tracked.Count > 0)
        {
            var earliest = firstApplied.Values.Min();
            var codes = tracked.Keys.ToList();
            var days = await ProducedPallets()
                .Where(p => codes.Contains(p.Code13!) && p.DateCreated > earliest
                    && (f == null || p.DateCreated >= f) && (t2 == null || p.DateCreated < t2))
                .Select(p => new { Code13 = p.Code13!, Created = p.DateCreated!.Value })
                .ToListAsync(ct);
            foreach (var g in days
                         .Where(p => p.Created > firstApplied[tracked[p.Code13].Product.Id])
                         .GroupBy(p => new { p.Code13, p.Created.Date }))
            {
                var pr = tracked[g.Key.Code13].Product;
                var last = g.Max(p => p.Created);
                list.Add(new StockMovementDto
                {
                    Id = $"p{g.Key.Code13}-{last:yyyyMMdd}",
                    Date = last,
                    Type = "Production",
                    ProductId = pr.Id,
                    Description = pr.Description,
                    Size = pr.Size,
                    Reference = $"{g.Count():N0} pallets",
                    Qty = g.Count() * pr.Upp,
                    Direction = -1,
                });
            }
        }

        return list
            .OrderByDescending(m => m.Date)
            .ThenByDescending(m => m.Id, StringComparer.Ordinal)
            .Take(300)
            .ToList();
    }

    // POST /api/stock/bags/notes — add a note to the bag history, optionally about one
    // product. It moves no bags.
    [HttpPost("notes")]
    public async Task<IActionResult> AddNote([FromBody] BagNoteInput input, CancellationToken ct = default)
    {
        var text = (input.Note ?? "").Trim();
        if (text.Length == 0) return BadRequest("Type a note.");
        if (text.Length > 500) return BadRequest("A note can be up to 500 characters.");
        if (input.ProductId != null
            && !await _db.Set<Product>().AnyAsync(p => p.Id == input.ProductId && p.DateDeleted == null, ct))
            return BadRequest("Product not found.");
        _db.Add(new BagStockNote
        {
            Note = text,
            ProductId = input.ProductId,
            CreatedById = this.GetUserId(),
            DateCreated = DateTime.Now,
        });
        await _db.SaveChangesAsync(ct);
        return NoContent();
    }

    // GET /api/stock/bags/entries — bag takes and deliveries, newest first.
    [HttpGet("entries")]
    public async Task<ActionResult<IEnumerable<BagEntryDto>>> Entries(CancellationToken ct = default)
    {
        return await (
            from e in _db.Set<BagStockEntry>().AsNoTracking()
            where e.DateDeleted == null
            join u in _db.Set<GlobeweighUser>().AsNoTracking() on e.CreatedById equals (int?)u.Id into uj
            from u in uj.DefaultIfEmpty()
            orderby e.DateCreated descending, e.Id descending
            select new BagEntryDto
            {
                Id = e.Id,
                EntryType = e.EntryType,
                DateCreated = e.DateCreated,
                DateApplied = e.DateApplied,
                CreatedBy = u != null ? (u.FirstName + " " + u.Surname) : null,
                ProductCount = _db.Set<BagStockEntryItem>().Count(i => i.BagStockEntryId == e.Id),
                BagCount = _db.Set<BagStockEntryItem>()
                    .Where(i => i.BagStockEntryId == e.Id)
                    .Sum(i => (int?)i.Quantity) ?? 0,
            }).ToListAsync(ct);
    }

    // GET /api/stock/bags/entries/{id} — one entry with its items. SystemQuantity is the
    // snapshot taken when a take was made current; on an open take it is the live count.
    [HttpGet("entries/{id:int}")]
    public async Task<ActionResult<BagEntryDetailDto>> Entry(int id, CancellationToken ct = default)
    {
        var e = await _db.Set<BagStockEntry>().AsNoTracking()
            .FirstOrDefaultAsync(x => x.Id == id && x.DateDeleted == null, ct);
        if (e == null) return NotFound();
        var items = await _db.Set<BagStockEntryItem>().AsNoTracking()
            .Where(i => i.BagStockEntryId == id)
            .OrderBy(i => i.Id)
            .ToListAsync(ct);
        var ids = items.Select(i => i.ProductId).ToList();
        var products = await _db.Set<Product>().AsNoTracking()
            .Where(p => ids.Contains(p.Id))
            .ToDictionaryAsync(p => p.Id, ct);
        var live = e.EntryType == BagStockEntry.Take && e.DateApplied == null
            ? (await BagStatesAsync(ct)).ToDictionary(s => s.Product.Id, s => s.Bags ?? 0)
            : null;
        return new BagEntryDetailDto
        {
            Id = e.Id,
            EntryType = e.EntryType,
            DateCreated = e.DateCreated,
            DateApplied = e.DateApplied,
            ProductCount = items.Count,
            BagCount = items.Sum(i => i.Quantity),
            Items = items.Select(i =>
            {
                var pr = products.GetValueOrDefault(i.ProductId);
                return new BagEntryItemDto
                {
                    Id = i.Id,
                    ProductId = i.ProductId,
                    Gtin = pr?.Gtin,
                    Description = pr?.Description,
                    Size = pr?.Size,
                    Upp = pr?.Upp,
                    Quantity = i.Quantity,
                    SystemQuantity = live != null ? live.GetValueOrDefault(i.ProductId) : i.SystemQuantity,
                };
            }).ToList(),
        };
    }

    // POST /api/stock/bags/takes — save a bag stock take (open: nothing changes until it
    // is made current). Only the products that were counted are sent.
    [HttpPost("takes")]
    public async Task<ActionResult<BagEntryDto>> CreateTake([FromBody] BagEntryInput input, CancellationToken ct = default)
    {
        var err = await ValidateAsync(input, allowZero: true, ct);
        if (err != null) return BadRequest(err);
        return await SaveNewAsync(BagStockEntry.Take, input, applied: false, ct);
    }

    // PUT /api/stock/bags/takes/{id} — replace an open take's counts.
    [HttpPut("takes/{id:int}")]
    public async Task<ActionResult<BagEntryDto>> UpdateTake(int id, [FromBody] BagEntryInput input, CancellationToken ct = default)
    {
        var err = await ValidateAsync(input, allowZero: true, ct);
        if (err != null) return BadRequest(err);
        var e = await _db.Set<BagStockEntry>()
            .FirstOrDefaultAsync(x => x.Id == id && x.DateDeleted == null, ct);
        if (e == null) return NotFound();
        if (e.EntryType != BagStockEntry.Take) return BadRequest("Only a bag stock take can be edited.");
        if (e.DateApplied != null)
            return BadRequest("This bag take has been made current and can no longer be edited.");

        var now = DateTime.Now;
        var existing = await _db.Set<BagStockEntryItem>().Where(i => i.BagStockEntryId == id).ToListAsync(ct);
        _db.RemoveRange(existing);
        foreach (var i in input.Items)
            _db.Add(new BagStockEntryItem { BagStockEntryId = id, ProductId = i.ProductId, Quantity = i.Quantity, DateCreated = now });
        await _db.SaveChangesAsync(ct);
        return new BagEntryDto { Id = e.Id, EntryType = e.EntryType, DateCreated = e.DateCreated };
    }

    // POST /api/stock/bags/received — a delivery of new bags; counts straight away.
    [HttpPost("received")]
    public async Task<ActionResult<BagEntryDto>> Received([FromBody] BagEntryInput input, CancellationToken ct = default)
    {
        var err = await ValidateAsync(input, allowZero: false, ct);
        if (err != null) return BadRequest(err);
        return await SaveNewAsync(BagStockEntry.Received, input, applied: true, ct);
    }

    // POST /api/stock/bags/takes/{id}/make-current — the counted figures become the bag
    // stock for the counted products (others are untouched). The system's figure at this
    // moment is stamped on each item so the history can show the difference.
    [HttpPost("takes/{id:int}/make-current")]
    public async Task<IActionResult> MakeCurrent(int id, CancellationToken ct = default)
    {
        var e = await _db.Set<BagStockEntry>()
            .FirstOrDefaultAsync(x => x.Id == id && x.DateDeleted == null, ct);
        if (e == null) return NotFound();
        if (e.EntryType != BagStockEntry.Take) return BadRequest("Only a bag stock take can be made current.");
        if (e.DateApplied != null) return BadRequest("This bag take has already been made current.");

        var items = await _db.Set<BagStockEntryItem>().Where(i => i.BagStockEntryId == id).ToListAsync(ct);
        if (items.Count == 0) return BadRequest("This bag take has no counted products.");
        var live = (await BagStatesAsync(ct)).ToDictionary(s => s.Product.Id, s => s.Bags ?? 0);
        foreach (var i in items)
            i.SystemQuantity = live.GetValueOrDefault(i.ProductId);
        e.DateApplied = DateTime.Now;
        await _db.SaveChangesAsync(ct);
        return NoContent();
    }

    // DELETE /api/stock/bags/entries/{id} — soft-delete an open take, or a delivery that
    // was entered wrongly (its bags come back off the count). A take that has been made
    // current stays: later counts are built on it.
    [HttpDelete("entries/{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken ct = default)
    {
        var e = await _db.Set<BagStockEntry>()
            .FirstOrDefaultAsync(x => x.Id == id && x.DateDeleted == null, ct);
        if (e == null) return NotFound();
        if (e.EntryType == BagStockEntry.Take && e.DateApplied != null)
            return BadRequest("This bag take has been made current and can no longer be deleted.");
        e.DateDeleted = DateTime.Now;
        await _db.SaveChangesAsync(ct);
        return NoContent();
    }

    private async Task<ActionResult<BagEntryDto>> SaveNewAsync(
        string type, BagEntryInput input, bool applied, CancellationToken ct)
    {
        var now = DateTime.Now;
        var e = new BagStockEntry
        {
            EntryType = type,
            CreatedById = this.GetUserId(),
            DateCreated = now,
            DateApplied = applied ? now : null,
        };
        await using var tx = await _db.Database.BeginTransactionAsync(ct);
        _db.Add(e);
        await _db.SaveChangesAsync(ct);
        foreach (var i in input.Items)
            _db.Add(new BagStockEntryItem { BagStockEntryId = e.Id, ProductId = i.ProductId, Quantity = i.Quantity, DateCreated = now });
        await _db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return new BagEntryDto { Id = e.Id, EntryType = e.EntryType, DateCreated = e.DateCreated, DateApplied = e.DateApplied };
    }

    private async Task<string?> ValidateAsync(BagEntryInput input, bool allowZero, CancellationToken ct)
    {
        if (input.Items.Count == 0) return "Enter a bag quantity for at least one product.";
        if (input.Items.Any(i => i.Quantity < 0)) return "Bag quantities cannot be negative.";
        if (!allowZero && input.Items.Any(i => i.Quantity == 0)) return "Bag quantities must be more than zero.";
        if (input.Items.GroupBy(i => i.ProductId).Any(g => g.Count() > 1))
            return "The same product appears more than once.";
        var ids = input.Items.Select(i => i.ProductId).ToList();
        var found = await _db.Set<Product>().CountAsync(p => ids.Contains(p.Id) && p.DateDeleted == null, ct);
        return found == ids.Count ? null : "Product not found.";
    }
}

public class BagSummaryDto
{
    public int ProductId { get; set; }
    public string? Gtin { get; set; }
    public string? Description { get; set; }
    public int? Size { get; set; }
    public int Upp { get; set; }
    public int CategoryId { get; set; }
    public string? Category { get; set; }
    public int? BagCount { get; set; } // null = not tracked yet
}

public class BagEntryDto
{
    public int Id { get; set; }
    public string EntryType { get; set; } = "";
    public DateTime DateCreated { get; set; }
    public DateTime? DateApplied { get; set; }
    public string? CreatedBy { get; set; }
    public int ProductCount { get; set; }
    public int BagCount { get; set; }
}

public class BagEntryDetailDto : BagEntryDto
{
    public List<BagEntryItemDto> Items { get; set; } = [];
}

public class BagEntryItemDto
{
    public int Id { get; set; }
    public int ProductId { get; set; }
    public string? Gtin { get; set; }
    public string? Description { get; set; }
    public int? Size { get; set; }
    public int? Upp { get; set; }
    public int Quantity { get; set; }
    public int? SystemQuantity { get; set; }
}

public class BagEntryItemInput
{
    public int ProductId { get; set; }
    public int Quantity { get; set; }
}

public class BagNoteInput
{
    public string? Note { get; set; }
    public int? ProductId { get; set; }
}

public class BagEntryInput
{
    public List<BagEntryItemInput> Items { get; set; } = [];
}
