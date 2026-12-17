using Globeweigh.Api.Data;
using Globeweigh.Api.Data.Entities;
using Globeweigh.Api.Data.ReadModels;
using Microsoft.EntityFrameworkCore;

namespace Globeweigh.Api.Services;

// The Sage stock-list mirror (SageStock) and the Evergreen -> Sage product mapping
// (Product.SageStockCode) behind Admin > Sage Link > Products.
public static class SageStockMirror
{
    // ---- The contract with the sidecar ------------------------------------------------
    // PUT /api/sage/sidecar/stock. Field names match the sidecar's StockRow
    // (SageSopWriter.cs) — change both together.

    public class Snapshot
    {
        public string? Machine { get; set; }
        public string? Company { get; set; }
        public int ReadMs { get; set; }
        public List<StockIn> Stock { get; set; } = [];
    }

    public class StockIn
    {
        public string? StockCode { get; set; }
        public string? Description { get; set; }
        public string? NominalCode { get; set; }
        public short TaxCode { get; set; }
        public double SalesPrice { get; set; }
        public string? UnitOfSale { get; set; }
        public string? Category { get; set; }
        public double QtyInStock { get; set; }
        public bool Inactive { get; set; }
    }

    // Upsert by stock code (FirstSeenUtc survives); codes no longer in Sage are deleted. A
    // product still mapped to a deleted code keeps its mapping — the page shows it as a
    // problem, which is what the office needs to see. Returns the row count.
    public static async Task<int> ReplaceAsync(GbEvergreenContext db, Snapshot snap, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        await using var tx = await db.Database.BeginTransactionAsync(ct);

        var existing = await db.Set<SageStock>()
            .ToDictionaryAsync(s => s.StockCode, StringComparer.OrdinalIgnoreCase, ct);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var s in snap.Stock)
        {
            var key = Key(s.StockCode);
            if (key.Length == 0 || key.Length > 30 || !seen.Add(key)) continue;
            if (!existing.TryGetValue(key, out var row))
            {
                row = new SageStock { StockCode = key, FirstSeenUtc = now };
                db.Add(row);
            }
            row.Description = T(s.Description, 60);
            row.NominalCode = T(s.NominalCode, 8);
            row.TaxCode = s.TaxCode;
            row.SalesPrice = Money(s.SalesPrice, 4);
            row.UnitOfSale = T(s.UnitOfSale, 20);
            row.Category = T(s.Category, 30);
            row.QtyInStock = Money(s.QtyInStock, 3);
            row.Inactive = s.Inactive;
            row.LastSeenUtc = now;
        }
        foreach (var gone in existing.Where(kv => !seen.Contains(kv.Key)))
            db.Remove(gone.Value);

        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return seen.Count;
    }

    // ---- The mapping ------------------------------------------------------------------

    public record StockDto(
        string StockCode, string? Description, string? NominalCode, short TaxCode, decimal SalesPrice,
        string? UnitOfSale, string? Category, bool Inactive, int MappedProducts);

    // Status: Mapped | Unmapped | Missing (mapped to a code Sage no longer has) | Inactive
    // (mapped to a product Sage has marked inactive).
    // Size (litres) and Upp (bags per pallet) are there for the page's "closest matches": Sage
    // carries both inside its description text.
    public record ProductDto(
        int Id, string? SkuCode, string? Description, int? Size, int Upp, string? SageStockCode, string? SageDescription,
        string Status, string? SuggestedCode, string? SuggestedDescription, string? SuggestedWhy,
        string? CategoryName = null, int Orders = 0,
        // Hidden from the mapping list: the product itself, or its whole category.
        int CategoryId = 0, bool Hidden = false, bool CategoryHidden = false);

    // A category on the grid, in display order.
    public record CategoryDto(int Id, string? Name, bool Hidden, int Products);

    public record Mapping(List<ProductDto> Products, List<StockDto> Stock, List<CategoryDto> Categories);

    public const string Mapped = "Mapped", Unmapped = "Unmapped", Missing = "Missing", InactiveInSage = "Inactive";

    public static async Task<Mapping> BuildAsync(GbEvergreenContext db, CancellationToken ct)
    {
        var stock = await db.Set<SageStock>().AsNoTracking().OrderBy(s => s.StockCode).ToListAsync(ct);
        var products = await db.Set<Product>().AsNoTracking()
            .Where(p => p.DateDeleted == null)
            .OrderBy(p => p.Description)
            .Select(p => new { p.Id, p.SkuCode, p.Description, p.Size, p.Upp, p.SageStockCode, p.CategoryId })
            .ToListAsync(ct);

        // The page lists products under their category, as the Products page does.
        var categories = (await db.Set<ProductRow>().AsNoTracking()
                .Select(p => new { p.Id, p.CategoryName })
                .ToListAsync(ct))
            .GroupBy(p => p.Id)
            .ToDictionary(g => g.Key, g => g.First().CategoryName);

        // How many Evergreen orders (not deleted) carry each product: says which products are
        // worth mapping first, and which have never been sold.
        var orderCounts = await (
                from i in db.Set<DispatchOrderItemEntity>().AsNoTracking()
                join o in db.Set<DispatchOrderEntity>().AsNoTracking() on i.OrderId equals o.Id
                where o.DateDeleted == null
                group i by i.ProductId into g
                select new { ProductId = g.Key, Orders = g.Select(x => x.OrderId).Distinct().Count() })
            .ToDictionaryAsync(x => x.ProductId, x => x.Orders, ct);

        var hidden = await db.Set<SageMappingHidden>().AsNoTracking().Select(h => new { h.Kind, h.RefId }).ToListAsync(ct);
        var hiddenProducts = hidden.Where(h => h.Kind == SageMappingHidden.Product).Select(h => h.RefId).ToHashSet();
        var hiddenCategories = hidden.Where(h => h.Kind == SageMappingHidden.Category).Select(h => h.RefId).ToHashSet();

        var byCode = stock.ToDictionary(s => s.StockCode, StringComparer.OrdinalIgnoreCase);
        // A suggestion is only offered when it is the one Sage product with that description.
        var byDescription = stock
            .Where(s => !s.Inactive && Norm(s.Description).Length > 0)
            .GroupBy(s => Norm(s.Description))
            .Where(g => g.Count() == 1)
            .ToDictionary(g => g.Key, g => g.First());

        var mappedCount = products
            .Where(p => !string.IsNullOrWhiteSpace(p.SageStockCode))
            .GroupBy(p => Key(p.SageStockCode))
            .ToDictionary(g => g.Key, g => g.Count(), StringComparer.OrdinalIgnoreCase);

        var rows = new List<ProductDto>(products.Count);
        foreach (var p in products)
        {
            var code = Key(p.SageStockCode);
            if (code.Length > 0)
            {
                byCode.TryGetValue(code, out var s);
                rows.Add(new ProductDto(p.Id, p.SkuCode, p.Description, p.Size, p.Upp, code, s?.Description,
                    s == null ? Missing : s.Inactive ? InactiveInSage : Mapped, null, null, null,
                    categories.GetValueOrDefault(p.Id), orderCounts.GetValueOrDefault(p.Id),
                    p.CategoryId, hiddenProducts.Contains(p.Id), hiddenCategories.Contains(p.CategoryId)));
                continue;
            }

            SageStock? hit = null;
            string? why = null;
            var sku = Key(p.SkuCode);
            if (sku.Length > 0 && byCode.TryGetValue(sku, out var same) && !same.Inactive)
            {
                hit = same;
                why = "Same code";
            }
            else if (byDescription.TryGetValue(Norm(p.Description), out var named))
            {
                hit = named;
                why = "Same description";
            }
            rows.Add(new ProductDto(p.Id, p.SkuCode, p.Description, p.Size, p.Upp, null, null, Unmapped,
                hit?.StockCode, hit?.Description, why, categories.GetValueOrDefault(p.Id), orderCounts.GetValueOrDefault(p.Id),
                p.CategoryId, hiddenProducts.Contains(p.Id), hiddenCategories.Contains(p.CategoryId)));
        }
        // Categories in the order set with the settings cog; any without a place come after,
        // alphabetically. Products follow their category, by name.
        var placed = await db.Set<SageMappingCategoryOrder>().AsNoTracking()
            .ToDictionaryAsync(o => o.CategoryId, o => o.SortOrder, ct);
        var categoryDtos = rows
            .GroupBy(r => r.CategoryId)
            .Select(g => new CategoryDto(g.Key, g.First().CategoryName, hiddenCategories.Contains(g.Key), g.Count()))
            .OrderBy(c => placed.TryGetValue(c.Id, out var at) ? at : int.MaxValue)
            .ThenBy(c => c.Name == null).ThenBy(c => c.Name, StringComparer.OrdinalIgnoreCase)
            .ToList();
        var rank = categoryDtos.Select((c, i) => (c.Id, i)).ToDictionary(x => x.Id, x => x.i);
        rows = rows
            .OrderBy(r => rank[r.CategoryId])
            .ThenBy(r => r.Description, StringComparer.OrdinalIgnoreCase)
            .ToList();

        var stockDtos = stock.Select(s => new StockDto(
            s.StockCode, s.Description, s.NominalCode, s.TaxCode, s.SalesPrice, s.UnitOfSale, s.Category, s.Inactive,
            mappedCount.TryGetValue(s.StockCode, out var n) ? n : 0)).ToList();
        return new Mapping(rows, stockDtos, categoryDtos);
    }

    // Point products at Sage stock codes (null/blank code = clear). Every code must be in the
    // mirror: a typo here would only surface as a failed export. Returns how many changed, or
    // an error message and nothing changed.
    public static async Task<(int Changed, string? Error)> SetAsync(
        GbEvergreenContext db, IReadOnlyCollection<(int ProductId, string? Code)> changes, CancellationToken ct)
    {
        var codes = changes.Select(c => Key(c.Code)).Where(c => c.Length > 0).Distinct().ToList();
        var known = (await db.Set<SageStock>().AsNoTracking()
                .Where(s => codes.Contains(s.StockCode)).Select(s => s.StockCode).ToListAsync(ct))
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        var unknown = codes.Where(c => !known.Contains(c)).ToList();
        if (unknown.Count > 0)
            return (0, "Not in the Sage stock list: " + string.Join(", ", unknown.Take(10)) + ".");

        var ids = changes.Select(c => c.ProductId).Distinct().ToList();
        var products = await db.Set<Product>().Where(p => ids.Contains(p.Id) && p.DateDeleted == null).ToDictionaryAsync(p => p.Id, ct);
        var changed = 0;
        foreach (var (id, raw) in changes)
        {
            if (!products.TryGetValue(id, out var p)) continue;
            var code = Key(raw);
            var value = code.Length == 0 ? null : code;
            if (string.Equals(p.SageStockCode, value, StringComparison.Ordinal)) continue;
            p.SageStockCode = value;
            changed++;
        }
        if (changed > 0) await db.SaveChangesAsync(ct);
        return (changed, null);
    }

    // The whole category order, first to last: replaces what was there.
    public static async Task SetCategoryOrderAsync(GbEvergreenContext db, IReadOnlyList<int> categoryIds, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.Set<SageMappingCategoryOrder>().ExecuteDeleteAsync(ct);
        var at = 0;
        foreach (var id in categoryIds.Distinct())
            db.Add(new SageMappingCategoryOrder { CategoryId = id, SortOrder = at++ });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    // Hide (or restore) products and whole categories on the mapping list. Idempotent: hiding
    // what is hidden, or restoring what is not, changes nothing. Returns how many rows changed.
    public static async Task<int> SetHiddenAsync(
        GbEvergreenContext db, IReadOnlyCollection<int> productIds, IReadOnlyCollection<int> categoryIds,
        bool hide, int? userId, CancellationToken ct)
    {
        var wanted = productIds.Distinct().Select(id => (Kind: SageMappingHidden.Product, RefId: id))
            .Concat(categoryIds.Distinct().Select(id => (Kind: SageMappingHidden.Category, RefId: id)))
            .ToList();
        if (wanted.Count == 0) return 0;

        var existing = await db.Set<SageMappingHidden>().ToListAsync(ct);
        var changed = 0;
        foreach (var (kind, refId) in wanted)
        {
            var row = existing.FirstOrDefault(h => h.Kind == kind && h.RefId == refId);
            if (hide && row == null)
            {
                db.Add(new SageMappingHidden { Kind = kind, RefId = refId, HiddenById = userId, HiddenUtc = DateTime.UtcNow });
                changed++;
            }
            else if (!hide && row != null)
            {
                db.Remove(row);
                changed++;
            }
        }
        if (changed > 0) await db.SaveChangesAsync(ct);
        return changed;
    }

    public static string Key(string? code) => (code ?? "").Trim().ToUpperInvariant();

    // Letters and digits only, lower-cased: "Multi-Purpose Compost 50L" == "MULTI PURPOSE COMPOST 50 L".
    private static string Norm(string? s) =>
        new string((s ?? "").Where(char.IsLetterOrDigit).Select(char.ToLowerInvariant).ToArray());

    private static decimal Money(double v, int dp) =>
        double.IsNaN(v) || double.IsInfinity(v) || Math.Abs(v) > 1e13 ? 0m : (decimal)Math.Round(v, dp);

    private static string? T(string? s, int max)
    {
        if (s == null) return null;
        var v = s.Trim();
        if (v.Length == 0) return null;
        return v.Length <= max ? v : v[..max];
    }
}
