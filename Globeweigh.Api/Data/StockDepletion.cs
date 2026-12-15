using Globeweigh.Api.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace Globeweigh.Api.Data;

// Dispatch-time stock depletion. Stock is counts-only: which physical pallets left
// doesn't matter — dispatching an order marks the OLDEST in-stock pallets of each
// product out of stock (method "Dispatch"), one per dispatched pallet, and writes the
// StockHistory audit rows. Make Current Stock remains the periodic correction.
public static class StockDepletion
{
    // Call at weigh-out for each order being dispatched (both the Touch/Picking
    // complete-load path and the admin weigh-out path). Adds StockHistory rows to the
    // context (caller saves) and runs the pallet updates immediately.
    public static async Task DispatchOrderAsync(
        GbEvergreenContext db, int orderId, DateTime now, CancellationToken ct)
    {
        var items = await (
            from i in db.Set<DispatchOrderItemEntity>().AsNoTracking()
            where i.OrderId == orderId
            join pr in db.Set<Product>().AsNoTracking() on i.ProductId equals pr.Id into pj
            from pr in pj.DefaultIfEmpty()
            select new
            {
                i.ProductId,
                Ordered = i.Quantity ?? 0,
                Gtin13 = pr != null ? pr.Gtin13 : null,
                SoldBy = pr != null ? pr.SoldBy : null,
            }).ToListAsync(ct);
        if (items.Count == 0) return;

        // What actually left: picked pallets per product; ordered quantity as the
        // fallback when a line was dispatched without picking.
        // Deliberately keyed off the ORDER LINES: a pick with no surviving line was
        // orphaned by an order edit (the line was removed after picking) and never
        // shipped — depleting it here would write off pallets still sitting in the yard.
        var picked = await db.Set<DispatchOrderPickedEntity>().AsNoTracking()
            .Where(p => p.DispatchOrderId == orderId && p.DateDeleted == null)
            .GroupBy(p => new { p.ProductId, p.LocationId })
            .Select(g => new { g.Key.ProductId, g.Key.LocationId, Count = g.Count() })
            .ToListAsync(ct);

        foreach (var it in items)
        {
            // Sold by the cubic meter (raw peat): never stocked, so nothing to deplete or record.
            if (it.SoldBy == ProductSoldBy.CubicMeter) continue;

            // Picked is the truth (what physically left). A line with no picks depletes
            // nothing; the ordered quantity is only used when the WHOLE order was
            // dispatched without picking (manual/legacy path).
            // Per location the picks were made at (null: a pick with no location, or the
            // no-picks fallback).
            var byLocation = picked.Count > 0
                ? picked.Where(p => p.ProductId == it.ProductId)
                    .Select(p => (p.LocationId, p.Count)).ToList()
                : new List<(int? LocationId, int Count)> { (null, (int)Math.Ceiling(it.Ordered)) };
            var qty = byLocation.Sum(l => l.Count);
            db.Add(new StockHistory
            {
                EntityId = orderId,
                ProductId = it.ProductId,
                TransactionType = "Dispatch",
                Quantity = qty,
                DateCreated = now,
            });

            // Deplete oldest-first (FIFO) among the product's in-stock pallets — taking them
            // from the yard the tablet was picking at first, so each location's count drops
            // by what left it. If that yard's count has run out the rest comes off pallets
            // with no location, then any other, so the product's total is always right.
            if (it.Gtin13 == null) continue;
            foreach (var (locationId, count) in byLocation)
            {
                if (count <= 0) continue;
                var loc = locationId ?? 0; // 0 = no preference: plain oldest-first, as before
                await db.Database.ExecuteSqlInterpolatedAsync($@"
UPDATE cp SET DateOutOfStock = {now}, OutOfStockMethod = 'Dispatch'
FROM dbo.CodicoPallet cp
JOIN (SELECT id, ROW_NUMBER() OVER (ORDER BY
          CASE WHEN {loc} = 0 OR LocationId = {loc} THEN 0 WHEN LocationId IS NULL THEN 1 ELSE 2 END,
          DateCreated ASC, id ASC) AS rn
      FROM dbo.CodicoPallet
      WHERE Code13 = {it.Gtin13} AND DateOutOfStock IS NULL) r ON r.id = cp.id
WHERE r.rn <= {count}", ct);
            }
        }
    }
}
