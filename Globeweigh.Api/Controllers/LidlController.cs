using Globeweigh.Api.Auth;
using Globeweigh.Api.Data;
using Globeweigh.Api.Data.Entities;
using Globeweigh.Api.Data.ReadModels;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Globeweigh.Api.Controllers;

// Lidl orders (Dispatch > Lidl): the office's Lidl tracker spreadsheet, kept in the system.
//
// A Lidl order IS an ordinary dispatch order — made here through DispatchController.InsertOrder,
// so it is numbered, shown on Open Orders, loaded, picked and dispatched like any other — with a
// LidlOrder row beside it for what only Lidl needs. This controller reads the two together, one
// row per order, in the spreadsheet's five sections:
//
//   Order details   the order itself (the PO number is DispatchOrder.PoNumber)
//   Invoice         LidlOrder.InvoiceNo (typed, until Sage raises it) + the order confirmation
//                   email the Dispatch page already sends (DispatchOrderEmail)
//   Haulier         DispatchOrder.HaulierId, or the load's once it is on one
//   Delivery slot   LidlOrder.SlotDate / SlotTime / TsmReference / Linked
//   Loading         the order's load (WeighbridgeRecord) and its picks; only "paperwork back"
//                   is typed
//
// A section is done or it is not, and "n of 5" is counted HERE so every screen and export
// agrees on what complete means.
//
// Staged (FeatureFlag LidlOrders): while it is off only the super-admin gets in.
[ApiController]
[Authorize]
[Route("api/lidl")]
public class LidlController : ControllerBase
{
    private const string Feature = "LidlOrders";

    private readonly GbEvergreenContext _db;

    public LidlController(GbEvergreenContext db) => _db = db;

    private async Task<bool> CanUseAsync(CancellationToken ct) =>
        await _db.Set<FeatureFlagEntity>().AsNoTracking().AnyAsync(f => f.Name == Feature && f.Enabled, ct)
        || await this.IsSuperAdminAsync(_db, ct);

    private ObjectResult Refused() =>
        StatusCode(403, new { message = "Lidl orders are not switched on." });

    private BadRequestObjectResult Bad(string message) => BadRequest(new { message });

    // GET /api/lidl/access/me — whether Dispatch offers the Lidl tab.
    [HttpGet("access/me")]
    public async Task<ActionResult<object>> AccessMe(CancellationToken ct = default) =>
        new { canView = await CanUseAsync(ct) };

    // ---- Setup: the lines and the depots ----

    // GET /api/lidl/setup — the lines (sub-tabs) and the depots, each with what it points at
    // named, so the screen can say when one is not linked yet.
    [HttpGet("setup")]
    public async Task<ActionResult<LidlSetupDto>> Setup(CancellationToken ct = default)
    {
        if (!await CanUseAsync(ct)) return Refused();
        return await LoadSetup(ct);
    }

    private async Task<LidlSetupDto> LoadSetup(CancellationToken ct)
    {
        var depots = await _db.Set<LidlDepot>().AsNoTracking().OrderBy(d => d.SortOrder).ThenBy(d => d.Id).ToListAsync(ct);
        var lines = await _db.Set<LidlLine>().AsNoTracking()
            .Where(l => l.DateDeleted == null)
            .OrderBy(l => l.SortOrder).ThenBy(l => l.Id)
            .ToListAsync(ct);

        var customerIds = depots.Select(d => d.CustomerId).Where(i => i > 0).Distinct().ToList();
        var customers = await _db.Set<CustomerSupplier>().AsNoTracking()
            .Where(c => customerIds.Contains(c.Id))
            .ToDictionaryAsync(c => c.Id, c => c.Name, ct);
        var addressIds = depots.Select(d => d.AddressId).Where(i => i > 0).Distinct().ToList();
        var addresses = await _db.Set<CustomerSupplierAddress>().AsNoTracking()
            .Where(a => addressIds.Contains(a.Id))
            .ToDictionaryAsync(a => a.Id, ct);
        var productIds = lines.Select(l => l.ProductId).Where(i => i > 0).Distinct().ToList();
        var products = await _db.Set<Product>().AsNoTracking()
            .Where(p => productIds.Contains(p.Id))
            .ToDictionaryAsync(p => p.Id, ct);

        return new LidlSetupDto
        {
            Depots = depots.Select(d =>
            {
                addresses.TryGetValue(d.AddressId, out var a);
                return new LidlDepotDto
                {
                    Id = d.Id,
                    Code = d.Code,
                    Name = d.Name,
                    SupplierNo = d.SupplierNo,
                    CustomerId = d.CustomerId,
                    AddressId = d.AddressId,
                    CustomerName = customers.GetValueOrDefault(d.CustomerId),
                    Address = a == null ? null : string.Join(", ",
                        new[] { a.Address1, a.Address2, a.Address3 }
                            .Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s!.Trim())),
                };
            }).ToList(),
            Lines = lines.Select(l =>
            {
                products.TryGetValue(l.ProductId, out var p);
                return new LidlLineDto
                {
                    Id = l.Id,
                    Name = l.Name,
                    ProductId = l.ProductId,
                    ProductDescription = p == null ? null
                        : p.Size is > 0 ? $"{p.Description?.Trim()} {p.Size}L" : p.Description?.Trim(),
                    Upp = p?.Upp ?? 0,
                    LidlProductNo = l.LidlProductNo,
                    Pallets = l.Pallets,
                    DepotCodes = l.DepotCodeList(),
                };
            }).ToList(),
        };
    }

    // POST /api/lidl/lines — a new line (sub-tab).
    [HttpPost("lines")]
    public async Task<ActionResult<LidlSetupDto>> AddLine([FromBody] LidlLineInput input, CancellationToken ct = default)
    {
        if (!await CanUseAsync(ct)) return Refused();
        var line = new LidlLine
        {
            SortOrder = (await _db.Set<LidlLine>().MaxAsync(l => (int?)l.SortOrder, ct) ?? 0) + 1,
        };
        if (await ApplyLine(line, input, ct) is { } bad) return Bad(bad);
        _db.Add(line);
        await _db.SaveChangesAsync(ct);
        return await LoadSetup(ct);
    }

    // PUT /api/lidl/lines/{id} — rename a line, or change its product, number, load size, depots.
    // Orders already made keep what they were made with; this is the template for the next.
    [HttpPut("lines/{id:int}")]
    public async Task<ActionResult<LidlSetupDto>> UpdateLine(int id, [FromBody] LidlLineInput input, CancellationToken ct = default)
    {
        if (!await CanUseAsync(ct)) return Refused();
        var line = await _db.Set<LidlLine>().FirstOrDefaultAsync(l => l.Id == id && l.DateDeleted == null, ct);
        if (line == null) return NotFound();
        if (await ApplyLine(line, input, ct) is { } bad) return Bad(bad);
        await _db.SaveChangesAsync(ct);
        return await LoadSetup(ct);
    }

    // DELETE /api/lidl/lines/{id} — take a line's tab away. Refused while it has orders that are
    // not finished: they would vanish from the tracker with work still owed on them.
    [HttpDelete("lines/{id:int}")]
    public async Task<ActionResult<LidlSetupDto>> DeleteLine(int id, CancellationToken ct = default)
    {
        if (!await CanUseAsync(ct)) return Refused();
        var line = await _db.Set<LidlLine>().FirstOrDefaultAsync(l => l.Id == id && l.DateDeleted == null, ct);
        if (line == null) return NotFound();
        var open = (await LoadRows(id, null, ct)).Count(r => !r.Complete);
        if (open > 0)
            return Bad($"{line.Name} still has {open} order{(open == 1 ? "" : "s")} that are not complete.");
        line.DateDeleted = DateTime.Now;
        await _db.SaveChangesAsync(ct);
        return await LoadSetup(ct);
    }

    private async Task<string?> ApplyLine(LidlLine line, LidlLineInput input, CancellationToken ct)
    {
        var name = (input.Name ?? "").Trim();
        if (name.Length == 0) return "Give the line a name.";
        if (name.Length > 60) return "The name is too long (60 characters at most).";
        if (input.Pallets < 1 || input.Pallets > 99) return "Pallets per order must be between 1 and 99.";
        if (input.ProductId > 0 && !await _db.Set<Product>().AsNoTracking()
                .AnyAsync(p => p.Id == input.ProductId && p.DateDeleted == null, ct))
            return "That product no longer exists.";

        var known = await _db.Set<LidlDepot>().AsNoTracking().Select(d => d.Code).ToListAsync(ct);
        var codes = (input.DepotCodes ?? Array.Empty<string>())
            .Select(c => (c ?? "").Trim())
            .Where(c => known.Contains(c, StringComparer.OrdinalIgnoreCase))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        if (codes.Count == 0) return "Tick at least one depot.";

        line.Name = name;
        line.ProductId = Math.Max(0, input.ProductId);
        line.LidlProductNo = Clean(input.LidlProductNo, 20);
        line.Pallets = input.Pallets;
        line.DepotCodes = string.Join(",", codes);
        return null;
    }

    // PUT /api/lidl/depots/{id} — which customer + delivery address a depot's orders are raised
    // against, and the supplier number its PO numbers start with.
    [HttpPut("depots/{id:int}")]
    public async Task<ActionResult<LidlSetupDto>> UpdateDepot(int id, [FromBody] LidlDepotInput input, CancellationToken ct = default)
    {
        if (!await CanUseAsync(ct)) return Refused();
        var depot = await _db.Set<LidlDepot>().FirstOrDefaultAsync(d => d.Id == id, ct);
        if (depot == null) return NotFound();
        var address = await _db.Set<CustomerSupplierAddress>().AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == input.AddressId, ct);
        if (address == null || address.CustomerSupplierId != input.CustomerId)
            return Bad("Pick the customer and one of its delivery addresses.");
        var supplierNo = (input.SupplierNo ?? "").Trim();
        if (supplierNo.Length == 0 || supplierNo.Length > 10 || !supplierNo.All(char.IsDigit))
            return Bad("The supplier number is the digits a PO number starts with, e.g. 2569.");
        depot.CustomerId = input.CustomerId;
        depot.AddressId = input.AddressId;
        depot.SupplierNo = supplierNo;
        await _db.SaveChangesAsync(ct);
        return await LoadSetup(ct);
    }

    // ---- The tracker ----

    // GET /api/lidl/orders?lineId=&year= — one line's orders, one row per order.
    //   no year: the ones still owed something (not 5 of 5), whenever they were made.
    //   year:    every order wanted in that year, complete or not ("Delivered this season").
    [HttpGet("orders")]
    public async Task<ActionResult<List<LidlOrderRowDto>>> Orders(
        [FromQuery] int lineId, [FromQuery] int? year = null, CancellationToken ct = default)
    {
        if (!await CanUseAsync(ct)) return Refused();
        var rows = await LoadRows(lineId, null, ct);
        return year is { } y
            ? rows.Where(r => !r.Complete || (r.SlotDate ?? r.DeliveryDate ?? r.DateCreated)?.Year == y).ToList()
            : rows.Where(r => !r.Complete).ToList();
    }

    // GET /api/lidl/summary — per line, how many orders are open and what they are missing: the
    // counts on the sub-tabs.
    [HttpGet("summary")]
    public async Task<ActionResult<List<LidlLineSummaryDto>>> Summary(CancellationToken ct = default)
    {
        if (!await CanUseAsync(ct)) return Refused();
        var rows = await LoadRows(null, null, ct);
        return rows.Where(r => !r.Complete)
            .GroupBy(r => r.LineId)
            .Select(g => new LidlLineSummaryDto { LineId = g.Key, Open = g.Count() })
            .ToList();
    }

    // Every (undeleted) Lidl order of a line — or of every line, or one order — joined to its
    // dispatch order, its load and its latest confirmation email, oldest wanted first.
    private async Task<List<LidlOrderRowDto>> LoadRows(int? lineId, int? lidlOrderId, CancellationToken ct)
    {
        var q = _db.Set<LidlOrder>().AsNoTracking().AsQueryable();
        if (lineId is { } l) q = q.Where(x => x.LidlLineId == l);
        if (lidlOrderId is { } one) q = q.Where(x => x.Id == one);
        var lidl = await q.ToListAsync(ct);
        if (lidl.Count == 0) return new();

        var orderIds = lidl.Select(x => x.DispatchOrderId).ToList();
        var orders = await _db.Set<DispatchOrderRow>().AsNoTracking()
            .Where(o => orderIds.Contains(o.Id) && o.DateDeleted == null)
            .ToDictionaryAsync(o => o.Id, ct);
        var onHold = (await _db.Set<DispatchOrderEntity>().AsNoTracking()
                .Where(o => orderIds.Contains(o.Id) && o.OnHold)
                .Select(o => o.Id).ToListAsync(ct))
            .ToHashSet();
        var upp = (await (
                from i in _db.Set<DispatchOrderItemEntity>().AsNoTracking()
                join p in _db.Set<Product>().AsNoTracking() on i.ProductId equals p.Id
                where orderIds.Contains(i.OrderId)
                select new { i.OrderId, p.Upp }).ToListAsync(ct))
            .GroupBy(x => x.OrderId).ToDictionary(g => g.Key, g => g.First().Upp);
        var emails = (await _db.Set<DispatchOrderEmail>().AsNoTracking()
                .Where(e => orderIds.Contains(e.DispatchOrderId) && e.Kind == DispatchOrderEmail.KindConfirmation)
                .OrderByDescending(e => e.DateSent).ThenByDescending(e => e.Id)
                .ToListAsync(ct))
            .GroupBy(e => e.DispatchOrderId).ToDictionary(g => g.Key, g => g.First());

        var loadIds = orders.Values.Select(o => o.WeighbridgeRecordId).Where(i => i > 0).Distinct().ToList();
        var loads = await _db.Set<WeighbridgeRecord>().AsNoTracking()
            .Where(w => loadIds.Contains(w.Id))
            .Select(w => new { w.Id, w.HaulierId, w.HaulierName, w.TrailerNo, w.VehicleReg, w.DateWeightOut })
            .ToDictionaryAsync(w => w.Id, ct);
        var haulierIds = loads.Values.Select(w => w.HaulierId).Where(h => h > 0).Distinct().ToList();
        var haulierNames = await _db.Set<Haulier>().AsNoTracking()
            .Where(h => haulierIds.Contains(h.Id))
            .ToDictionaryAsync(h => h.Id, h => h.Name, ct);
        var depots = await _db.Set<LidlDepot>().AsNoTracking().ToDictionaryAsync(d => d.Id, ct);

        var rows = new List<LidlOrderRowDto>();
        foreach (var x in lidl)
        {
            // The order was deleted on Open Orders: it is gone from the tracker too.
            if (!orders.TryGetValue(x.DispatchOrderId, out var o)) continue;
            loads.TryGetValue(o.WeighbridgeRecordId, out var load);
            emails.TryGetValue(o.Id, out var email);
            depots.TryGetValue(x.LidlDepotId, out var depot);

            // The haulier and trailer are the load's once the order is on one that has them:
            // that is the lorry it actually went on.
            var loadHaulier = load == null ? null
                : (load.HaulierId > 0 ? haulierNames.GetValueOrDefault(load.HaulierId) : null) ?? load.HaulierName;
            var row = new LidlOrderRowDto
            {
                Id = x.Id,
                LineId = x.LidlLineId,
                DispatchOrderId = o.Id,
                OrderNo = o.OrderNo,
                PoNumber = o.PoNumber,
                DepotId = x.LidlDepotId,
                DepotCode = depot?.Code,
                DepotName = depot?.Name,
                DeliveryDate = o.DeliveryDate,
                DateCreated = o.DateCreated,
                Pallets = o.TotalQuantityOrdered,
                Upp = upp.GetValueOrDefault(o.Id),
                LidlProductNo = x.LidlProductNo,
                OnHold = onHold.Contains(o.Id),
                InvoiceNo = x.InvoiceNo,
                EmailedAt = email?.DateSent,
                EmailedTo = email?.SentTo,
                HaulierId = o.HaulierId,
                HaulierName = !string.IsNullOrWhiteSpace(loadHaulier) ? loadHaulier!.Trim() : o.HaulierName?.Trim(),
                SlotDate = x.SlotDate,
                SlotTime = x.SlotTime,
                TsmReference = x.TsmReference,
                Linked = x.Linked,
                LoadId = o.WeighbridgeRecordId > 0 ? o.WeighbridgeRecordId : null,
                TrailerNo = FirstText(load?.TrailerNo, load?.VehicleReg, o.TrailerNo, o.VehicleReg),
                PickedQuantity = o.PickedQuantity,
                DateDispatched = o.DateDispatched,
                PaperworkReturned = x.PaperworkReturned,
            };
            row.InvoiceDone = !string.IsNullOrWhiteSpace(row.InvoiceNo) && row.EmailedAt != null;
            row.HaulierDone = !string.IsNullOrWhiteSpace(row.HaulierName);
            row.SlotDone = row.SlotDate != null && !string.IsNullOrWhiteSpace(row.TsmReference);
            row.LoadingDone = row.DateDispatched != null && row.PaperworkReturned;
            // "Order details" is done by the order existing: it cannot be made without them.
            row.StepsDone = 1 + new[] { row.InvoiceDone, row.HaulierDone, row.SlotDone, row.LoadingDone }.Count(b => b);
            rows.Add(row);
        }
        return rows
            .OrderBy(r => r.SlotDate ?? r.DeliveryDate ?? DateTime.MaxValue)
            .ThenBy(r => r.OrderNo)
            .ToList();
    }

    private static string? FirstText(params string?[] values) =>
        values.FirstOrDefault(v => !string.IsNullOrWhiteSpace(v))?.Trim();

    private static string? Clean(string? s, int max)
    {
        s = (s ?? "").Trim();
        return s.Length == 0 ? null : s.Length > max ? s[..max] : s;
    }

    // POST /api/lidl/orders — a new Lidl order from its PO: an ordinary open order for the
    // depot's customer and address, with the line's product as its one item, and its tracker row.
    [HttpPost("orders")]
    public async Task<ActionResult<LidlOrderRowDto>> Create([FromBody] LidlOrderCreateInput input, CancellationToken ct = default)
    {
        if (!await CanUseAsync(ct)) return Refused();
        var line = await _db.Set<LidlLine>().AsNoTracking()
            .FirstOrDefaultAsync(l => l.Id == input.LineId && l.DateDeleted == null, ct);
        if (line == null) return NotFound();
        if (line.ProductId <= 0)
            return Bad($"{line.Name} has no product yet. Pick it in Setup first.");
        var depot = await _db.Set<LidlDepot>().AsNoTracking().FirstOrDefaultAsync(d => d.Id == input.DepotId, ct);
        if (depot == null || !line.DepotCodeList().Contains(depot.Code, StringComparer.OrdinalIgnoreCase))
            return Bad("Pick one of this line's depots.");
        if (depot.CustomerId <= 0 || depot.AddressId <= 0)
            return Bad($"{depot.Name} is not linked to a customer address yet. Link it in Setup first.");
        var po = Clean(input.PoNumber, 50);
        if (po == null) return Bad("Enter the Lidl PO number.");
        if (input.DeliveryDate == null) return Bad("Enter the date Lidl want it.");
        var pallets = input.Pallets ?? line.Pallets;
        if (pallets < 1 || pallets > 99) return Bad("Pallets must be between 1 and 99.");
        if (await PoInUse(po, null, ct) is { } clash) return Bad(clash);

        await using var tx = await _db.Database.BeginTransactionAsync(ct);
        var order = await DispatchController.InsertOrder(_db, new OrderInput
        {
            CustomerId = depot.CustomerId,
            AddressId = depot.AddressId,
            HaulierId = Math.Max(0, input.HaulierId),
            DeliveryDate = input.DeliveryDate.Value.Date,
            DeliveryIsWeek = false,
            PoNumber = po,
            Items =
            {
                new OrderItemInput
                {
                    ProductId = line.ProductId,
                    Quantity = pallets,
                    Price = await PriceFor(depot.CustomerId, line.ProductId, ct),
                },
            },
        }, this.GetUserId(), ct);
        var lidl = new LidlOrder
        {
            DispatchOrderId = order.Id,
            LidlLineId = line.Id,
            LidlDepotId = depot.Id,
            LidlProductNo = Clean(input.LidlProductNo, 20) ?? line.LidlProductNo,
            Linked = "No",
            CreatedById = this.GetUserId(),
            DateCreated = DateTime.Now,
        };
        _db.Add(lidl);
        await _db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        return (await LoadRows(null, lidl.Id, ct)).First();
    }

    // What the customer pays for the product: their own price where they have one (Products >
    // Costing), else their costing zone's. Null when neither is set; the order is still made and
    // the price can be put on it from Open Orders.
    private async Task<decimal?> PriceFor(int customerId, int productId, CancellationToken ct)
    {
        var own = await _db.Set<CustomerProductPrice>().AsNoTracking()
            .Where(p => p.CustomerSupplierId == customerId && p.ProductId == productId)
            .Select(p => (decimal?)p.Price)
            .FirstOrDefaultAsync(ct);
        if (own != null) return own;
        var zoneId = await _db.Set<CustomerSupplier>().AsNoTracking()
            .Where(c => c.Id == customerId).Select(c => c.CostingZoneId).FirstOrDefaultAsync(ct);
        if (zoneId <= 0) return null;
        return await _db.Set<CostingZonePriceEntity>().AsNoTracking()
            .Where(z => z.CostingZoneId == zoneId && z.ProductId == productId && !z.NA)
            .Select(z => (decimal?)z.Price)
            .FirstOrDefaultAsync(ct);
    }

    // A PO number is one delivery: the same one twice is a typing slip or a double entry.
    private async Task<string?> PoInUse(string po, int? exceptOrderId, CancellationToken ct)
    {
        var other = await (
            from x in _db.Set<LidlOrder>().AsNoTracking()
            join o in _db.Set<DispatchOrderEntity>().AsNoTracking() on x.DispatchOrderId equals o.Id
            where o.DateDeleted == null && o.PoNumber == po && (exceptOrderId == null || o.Id != exceptOrderId)
            select (int?)o.OrderNo).FirstOrDefaultAsync(ct);
        return other == null ? null : $"PO {po} is already on order {other}.";
    }

    // PUT /api/lidl/orders/{id} — save a tracker row. The whole row is sent each time; what it
    // may change depends on where the order has got to:
    //   always:              invoice no, slot, TSM reference, linked, paperwork back, Lidl product no
    //   until dispatched:    PO number, wanted date, haulier
    //   until on a load:     depot (the delivery address), pallets
    [HttpPut("orders/{id:int}")]
    public async Task<ActionResult<LidlOrderRowDto>> Update(int id, [FromBody] LidlOrderUpdateInput input, CancellationToken ct = default)
    {
        if (!await CanUseAsync(ct)) return Refused();
        var lidl = await _db.Set<LidlOrder>().FirstOrDefaultAsync(x => x.Id == id, ct);
        if (lidl == null) return NotFound();
        var order = await _db.Set<DispatchOrderEntity>().FirstOrDefaultAsync(o => o.Id == lidl.DispatchOrderId, ct);
        if (order == null || order.DateDeleted != null) return NotFound();

        var dispatched = order.DateDispatched != null;
        var onLoad = order.WeighbridgeRecordId > 0;

        if (!dispatched)
        {
            var po = Clean(input.PoNumber, 50);
            if (po == null) return Bad("Enter the Lidl PO number.");
            if (po != order.PoNumber && await PoInUse(po, order.Id, ct) is { } clash) return Bad(clash);
            if (input.DeliveryDate == null) return Bad("Enter the date Lidl want it.");
            order.PoNumber = po;
            if (order.DeliveryDate?.Date != input.DeliveryDate.Value.Date)
            {
                order.DeliveryDate = input.DeliveryDate.Value.Date;
                order.DeliveryIsWeek = false;
            }
            if (input.HaulierId > 0 && input.HaulierId != order.HaulierId
                && !await _db.Set<Haulier>().AsNoTracking().AnyAsync(h => h.Id == input.HaulierId && h.DateDeleted == null, ct))
                return Bad("That haulier no longer exists.");
            order.HaulierId = Math.Max(0, input.HaulierId);
        }

        if (input.DepotId != lidl.LidlDepotId)
        {
            if (dispatched || onLoad)
                return Bad("The depot cannot be changed once the order is on a load. Take it off the load first.");
            var line = await _db.Set<LidlLine>().AsNoTracking().FirstOrDefaultAsync(l => l.Id == lidl.LidlLineId, ct);
            var depot = await _db.Set<LidlDepot>().AsNoTracking().FirstOrDefaultAsync(d => d.Id == input.DepotId, ct);
            if (depot == null || line == null || !line.DepotCodeList().Contains(depot.Code, StringComparer.OrdinalIgnoreCase))
                return Bad("Pick one of this line's depots.");
            if (depot.CustomerId <= 0 || depot.AddressId <= 0)
                return Bad($"{depot.Name} is not linked to a customer address yet. Link it in Setup first.");
            lidl.LidlDepotId = depot.Id;
            order.CustomerId = depot.CustomerId;
            order.AddressId = depot.AddressId;
            order.AddressFull = await DispatchController.BuildAddressFull(_db, depot.AddressId, ct);
        }

        if (input.Pallets is { } pallets)
        {
            var items = await _db.Set<DispatchOrderItemEntity>().Where(i => i.OrderId == order.Id).ToListAsync(ct);
            // Only the simple case is changed from here: the one line the order was made with.
            // An order the office has since added lines to is edited on Open Orders.
            if (items.Count == 1 && items[0].Quantity != pallets)
            {
                if (dispatched || onLoad)
                    return Bad("The pallets cannot be changed once the order is on a load. Take it off the load first.");
                if (pallets < 1 || pallets > 99) return Bad("Pallets must be between 1 and 99.");
                items[0].Quantity = pallets;
            }
        }

        lidl.LidlProductNo = Clean(input.LidlProductNo, 20);
        lidl.InvoiceNo = Clean(input.InvoiceNo, 30);
        lidl.SlotDate = input.SlotDate?.Date;
        lidl.SlotTime = Clean(input.SlotTime, 20);
        lidl.TsmReference = Clean(input.TsmReference, 40);
        lidl.Linked = Clean(input.Linked, 60);
        lidl.PaperworkReturned = input.PaperworkReturned;
        await _db.SaveChangesAsync(ct);

        return (await LoadRows(null, lidl.Id, ct)).First();
    }
}

public class LidlSetupDto
{
    public List<LidlLineDto> Lines { get; set; } = new();
    public List<LidlDepotDto> Depots { get; set; } = new();
}

public class LidlLineDto
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public int ProductId { get; set; }
    public string? ProductDescription { get; set; }
    public int Upp { get; set; }
    public string? LidlProductNo { get; set; }
    public int Pallets { get; set; }
    public string[] DepotCodes { get; set; } = Array.Empty<string>();
}

public class LidlDepotDto
{
    public int Id { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string SupplierNo { get; set; } = "";
    public int CustomerId { get; set; }
    public int AddressId { get; set; }
    public string? CustomerName { get; set; }
    public string? Address { get; set; }
}

public class LidlLineInput
{
    public string? Name { get; set; }
    public int ProductId { get; set; }
    public string? LidlProductNo { get; set; }
    public int Pallets { get; set; } = 30;
    public string[]? DepotCodes { get; set; }
}

public class LidlDepotInput
{
    public int CustomerId { get; set; }
    public int AddressId { get; set; }
    public string? SupplierNo { get; set; }
}

public class LidlLineSummaryDto
{
    public int LineId { get; set; }
    public int Open { get; set; }
}

public class LidlOrderCreateInput
{
    public int LineId { get; set; }
    public int DepotId { get; set; }
    public string? PoNumber { get; set; }
    public DateTime? DeliveryDate { get; set; }
    public int? Pallets { get; set; }
    public int HaulierId { get; set; }
    public string? LidlProductNo { get; set; }
}

public class LidlOrderUpdateInput
{
    public string? PoNumber { get; set; }
    public DateTime? DeliveryDate { get; set; }
    public int DepotId { get; set; }
    public int? Pallets { get; set; }
    public string? LidlProductNo { get; set; }
    public int HaulierId { get; set; }
    public string? InvoiceNo { get; set; }
    public DateTime? SlotDate { get; set; }
    public string? SlotTime { get; set; }
    public string? TsmReference { get; set; }
    public string? Linked { get; set; }
    public bool PaperworkReturned { get; set; }
}

// One tracker row: a Lidl order in the spreadsheet's five sections.
public class LidlOrderRowDto
{
    public int Id { get; set; }
    public int LineId { get; set; }

    // Order details
    public int DispatchOrderId { get; set; }
    public int OrderNo { get; set; } // also the delivery note number
    public string? PoNumber { get; set; }
    public int DepotId { get; set; }
    public string? DepotCode { get; set; }
    public string? DepotName { get; set; }
    public DateTime? DeliveryDate { get; set; }
    public DateTime? DateCreated { get; set; }
    public int Pallets { get; set; }
    public int Upp { get; set; }
    public string? LidlProductNo { get; set; }
    public bool OnHold { get; set; }

    // Invoice
    public string? InvoiceNo { get; set; }
    public DateTime? EmailedAt { get; set; }
    public string? EmailedTo { get; set; }

    // Haulier
    public int HaulierId { get; set; }
    public string? HaulierName { get; set; }

    // Delivery slot
    public DateTime? SlotDate { get; set; }
    public string? SlotTime { get; set; }
    public string? TsmReference { get; set; }
    public string? Linked { get; set; }

    // Loading
    public int? LoadId { get; set; }
    public string? TrailerNo { get; set; }
    public int PickedQuantity { get; set; }
    public DateTime? DateDispatched { get; set; }
    public bool PaperworkReturned { get; set; }

    public bool InvoiceDone { get; set; }
    public bool HaulierDone { get; set; }
    public bool SlotDone { get; set; }
    public bool LoadingDone { get; set; }
    public int StepsDone { get; set; }
    public bool Complete => StepsDone >= 5;
    // Everything the office does before it leaves is done; it is waiting on the load.
    public bool Ready => InvoiceDone && HaulierDone && SlotDone && DateDispatched == null;
}
