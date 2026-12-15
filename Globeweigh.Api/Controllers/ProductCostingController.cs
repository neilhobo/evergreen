using System.Text.RegularExpressions;
using Globeweigh.Api.Auth;
using Globeweigh.Api.Data;
using Globeweigh.Api.Data.Entities;
using Globeweigh.Api.Data.ReadModels;
using Globeweigh.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Globeweigh.Api.Controllers;

// Product costing (Products > Costing): what a bag costs to make, against every costing zone's
// price. One read returns the whole sheet — rates, materials, zones, and every finished product
// with its cost worked out — and every write returns the sheet again, so the screen never shows
// a cost the server did not calculate.
//
// Staged (FeatureFlag ProductCosting): while it is off only the super-admin gets in; once it is
// on, office admins do too. Costs and margins are not for every signed-in user, so it is refused
// here, not just hidden. Every change is audited in SaveChanges (AuditedEntities, "ProductCosting").
[ApiController]
[Authorize]
[Route("api/product-costing")]
public class ProductCostingController : ControllerBase
{
    private const string Feature = "ProductCosting";
    // eUserRole: GlobeweighAdmin 1, OfficeAdmin 2.
    private static readonly int[] OfficeRoles = { 1, 2 };
    private const int FinishedProductTypeId = 1;

    private readonly GbEvergreenContext _db;

    public ProductCostingController(GbEvergreenContext db) => _db = db;

    private async Task<bool> CanUseAsync(CancellationToken ct)
    {
        if (await this.IsSuperAdminAsync(_db, ct)) return true;
        var on = await _db.Set<FeatureFlagEntity>().AsNoTracking().AnyAsync(f => f.Name == Feature && f.Enabled, ct);
        if (!on) return false;
        var id = this.GetUserId();
        return await _db.GlobeweighUsers.AsNoTracking().AnyAsync(u => u.Id == id && u.DateDeleted == null && OfficeRoles.Contains(u.RoleId), ct)
            || await _db.Set<UserRoleEntity>().AsNoTracking().AnyAsync(r => r.UserId == id && OfficeRoles.Contains(r.RoleId), ct);
    }

    private ObjectResult Refused() =>
        StatusCode(403, new { message = "Product costing is not available to this user." });

    // GET /api/product-costing/access/me — whether Products offers the Costing tab.
    [HttpGet("access/me")]
    public async Task<ActionResult<object>> AccessMe(CancellationToken ct = default) =>
        new { canView = await CanUseAsync(ct) };

    // GET /api/product-costing — the whole sheet.
    [HttpGet]
    public async Task<ActionResult<CostingSheetDto>> Get(CancellationToken ct = default)
    {
        if (!await CanUseAsync(ct)) return Refused();
        return await LoadAsync(ct);
    }

    // PUT /api/product-costing/rates — the shared costs. Only the fields sent are changed.
    [HttpPut("rates")]
    public async Task<ActionResult<CostingSheetDto>> UpdateRates([FromBody] RatesInput input, CancellationToken ct = default)
    {
        if (!await CanUseAsync(ct)) return Refused();
        var r = await _db.Set<CostRates>().FirstOrDefaultAsync(x => x.Id == CostRates.TheRow, ct);
        if (r == null) return NotFound(new { message = "The costing rates have not been set up." });

        var values = new[] { input.PalletCost, input.HoodingCost, input.LabourHours, input.LabourOperators, input.LabourRate, input.CbmPerPallet, input.EuroRate };
        if (values.Any(v => v is < 0)) return BadRequest(new { message = "A rate cannot be negative." });
        if (input.CbmPerPallet is <= 0) return BadRequest(new { message = "CBM per pallet must be more than 0." });
        if (input.EuroRate is <= 0) return BadRequest(new { message = "The euro rate must be more than 0." });

        r.PalletCost = input.PalletCost ?? r.PalletCost;
        r.HoodingCost = input.HoodingCost ?? r.HoodingCost;
        r.LabourHours = input.LabourHours ?? r.LabourHours;
        r.LabourOperators = input.LabourOperators ?? r.LabourOperators;
        r.LabourRate = input.LabourRate ?? r.LabourRate;
        r.CbmPerPallet = input.CbmPerPallet ?? r.CbmPerPallet;
        r.EuroRate = input.EuroRate ?? r.EuroRate;
        await _db.SaveChangesAsync(ct);
        return await LoadAsync(ct);
    }

    // PUT /api/product-costing/materials/{id} — a raw material's price.
    [HttpPut("materials/{id:int}")]
    public async Task<ActionResult<CostingSheetDto>> UpdateMaterial(int id, [FromBody] MaterialInput input, CancellationToken ct = default)
    {
        if (!await CanUseAsync(ct)) return Refused();
        if (input.Price < 0) return BadRequest(new { message = "A price cannot be negative." });
        var m = await _db.Set<CostMaterial>().FirstOrDefaultAsync(x => x.Id == id && x.DateDeleted == null, ct);
        if (m == null) return NotFound(new { message = "Raw material not found." });
        m.Price = input.Price;
        await _db.SaveChangesAsync(ct);
        return await LoadAsync(ct);
    }

    // POST /api/product-costing/products/{productId} — start costing a product: its pack size
    // from the product, 24 pallets a load, peat, no additives, no bag cost. All then edited on
    // the sheet.
    [HttpPost("products/{productId:int}")]
    public async Task<ActionResult<CostingSheetDto>> AddProduct(int productId, CancellationToken ct = default)
    {
        if (!await CanUseAsync(ct)) return Refused();
        var product = await _db.Set<Product>().AsNoTracking()
            .FirstOrDefaultAsync(p => p.Id == productId && p.DateDeleted == null, ct);
        if (product == null) return NotFound(new { message = "Product not found." });
        if (await _db.Set<ProductCost>().AnyAsync(c => c.ProductId == productId, ct))
            return await LoadAsync(ct);

        var materials = await _db.Set<CostMaterial>().AsNoTracking()
            .Where(m => m.DateDeleted == null).OrderBy(m => m.SortOrder).ToListAsync(ct);
        var baseMaterial = materials.FirstOrDefault(m => m.Kind == CostMaterial.KindBase);
        if (baseMaterial == null) return BadRequest(new { message = "No raw material is set up to cost from." });

        _db.Set<ProductCost>().Add(new ProductCost
        {
            ProductId = productId,
            BaseMaterialId = baseMaterial.Id,
            BagsPerPallet = Math.Max(product.Upp, 1),
            PalletsPerLoad = 24,
            BagCost = 0,
        });
        // A row per additive, at 0, so the first dose typed in is an update the trail records.
        var existing = await _db.Set<ProductCostMaterial>().Where(x => x.ProductId == productId).Select(x => x.MaterialId).ToListAsync(ct);
        foreach (var m in materials.Where(m => m.Kind == CostMaterial.KindAdditive && !existing.Contains(m.Id)))
            _db.Set<ProductCostMaterial>().Add(new ProductCostMaterial { ProductId = productId, MaterialId = m.Id, KgPerCube = 0 });
        await _db.SaveChangesAsync(ct);
        return await LoadAsync(ct);
    }

    // PUT /api/product-costing/products/{productId} — a costed product's pack details, bag cost
    // and raw material. Only the fields sent are changed.
    [HttpPut("products/{productId:int}")]
    public async Task<ActionResult<CostingSheetDto>> UpdateProduct(int productId, [FromBody] ProductCostInput input, CancellationToken ct = default)
    {
        if (!await CanUseAsync(ct)) return Refused();
        var c = await _db.Set<ProductCost>().FirstOrDefaultAsync(x => x.ProductId == productId, ct);
        if (c == null) return NotFound(new { message = "This product is not costed yet." });

        if (input.BagsPerPallet is <= 0) return BadRequest(new { message = "Bags per pallet must be at least 1." });
        if (input.PalletsPerLoad is <= 0) return BadRequest(new { message = "Pallets per load must be at least 1." });
        if (input.BagCost is < 0) return BadRequest(new { message = "A bag cost cannot be negative." });
        if (input.BaseMaterialId is { } baseId
            && !await _db.Set<CostMaterial>().AnyAsync(m => m.Id == baseId && m.Kind == CostMaterial.KindBase && m.DateDeleted == null, ct))
            return BadRequest(new { message = "That is not a raw material a product can be made of." });

        c.BagsPerPallet = input.BagsPerPallet ?? c.BagsPerPallet;
        c.PalletsPerLoad = input.PalletsPerLoad ?? c.PalletsPerLoad;
        c.BagCost = input.BagCost ?? c.BagCost;
        c.BaseMaterialId = input.BaseMaterialId ?? c.BaseMaterialId;
        await _db.SaveChangesAsync(ct);
        return await LoadAsync(ct);
    }

    // PUT /api/product-costing/products/{productId}/materials/{materialId} — kg of an additive
    // in a cube of the product. 0 takes it out of the recipe.
    [HttpPut("products/{productId:int}/materials/{materialId:int}")]
    public async Task<ActionResult<CostingSheetDto>> UpdateDose(int productId, int materialId, [FromBody] DoseInput input, CancellationToken ct = default)
    {
        if (!await CanUseAsync(ct)) return Refused();
        if (input.KgPerCube < 0) return BadRequest(new { message = "Kg per cube cannot be negative." });
        if (!await _db.Set<ProductCost>().AnyAsync(x => x.ProductId == productId, ct))
            return NotFound(new { message = "This product is not costed yet." });
        if (!await _db.Set<CostMaterial>().AnyAsync(m => m.Id == materialId && m.Kind == CostMaterial.KindAdditive && m.DateDeleted == null, ct))
            return NotFound(new { message = "Raw material not found." });

        var row = await _db.Set<ProductCostMaterial>().FirstOrDefaultAsync(x => x.ProductId == productId && x.MaterialId == materialId, ct);
        if (row == null)
        {
            // A material added after this product was costed: give it its row at 0 first, so the
            // dose itself is recorded as a change.
            row = new ProductCostMaterial { ProductId = productId, MaterialId = materialId, KgPerCube = 0 };
            _db.Set<ProductCostMaterial>().Add(row);
            await _db.SaveChangesAsync(ct);
        }
        row.KgPerCube = input.KgPerCube;
        await _db.SaveChangesAsync(ct);
        return await LoadAsync(ct);
    }

    // DELETE /api/product-costing/products/{productId} — stop costing a product. Its recipe goes
    // with it; the trail keeps what it was.
    [HttpDelete("products/{productId:int}")]
    public async Task<ActionResult<CostingSheetDto>> RemoveProduct(int productId, CancellationToken ct = default)
    {
        if (!await CanUseAsync(ct)) return Refused();
        var c = await _db.Set<ProductCost>().FirstOrDefaultAsync(x => x.ProductId == productId, ct);
        if (c != null)
        {
            _db.Set<ProductCostMaterial>().RemoveRange(_db.Set<ProductCostMaterial>().Where(x => x.ProductId == productId));
            _db.Set<ProductCost>().Remove(c);
            await _db.SaveChangesAsync(ct);
        }
        return await LoadAsync(ct);
    }

    // ---- the sheet -----------------------------------------------------------------------

    private async Task<CostingSheetDto> LoadAsync(CancellationToken ct)
    {
        var rates = await _db.Set<CostRates>().AsNoTracking().FirstOrDefaultAsync(x => x.Id == CostRates.TheRow, ct)
            ?? new CostRates { Id = CostRates.TheRow, CbmPerPallet = 4.5m, EuroRate = 0.85m };
        var materials = await _db.Set<CostMaterial>().AsNoTracking()
            .Where(m => m.DateDeleted == null).OrderBy(m => m.SortOrder).ThenBy(m => m.Id).ToListAsync(ct);
        var costs = await _db.Set<ProductCost>().AsNoTracking().ToDictionaryAsync(c => c.ProductId, ct);
        var doses = (await _db.Set<ProductCostMaterial>().AsNoTracking().ToListAsync(ct))
            .GroupBy(d => d.ProductId)
            .ToDictionary(g => g.Key, g => (IReadOnlyDictionary<int, decimal>)g.ToDictionary(d => d.MaterialId, d => d.KgPerCube));
        var products = await _db.Set<ProductRow>().AsNoTracking()
            .Where(p => p.ProductTypeId == FinishedProductTypeId && p.DateDeleted == null)
            .ToListAsync(ct);

        var zones = (await _db.Set<CostingZone>().AsNoTracking().Where(z => z.DateDeleted == null).ToListAsync(ct))
            .Select(ZoneDto)
            // Z1 before Z2, and within a zone the order the office made them in (COD before 30 Days).
            .OrderBy(z => GroupOrder(z.Group)).ThenBy(z => z.Name.Split('|')[0].Trim()).ThenBy(z => z.Id)
            .ToList();
        var zoneIds = zones.Select(z => z.Id).ToHashSet();
        // A zone price that is switched off (N/A) or 0 is no price at all.
        var prices = (await _db.Set<CostingZonePriceEntity>().AsNoTracking()
                .Where(p => !p.NA && p.Price > 0).ToListAsync(ct))
            .Where(p => zoneIds.Contains(p.CostingZoneId))
            .GroupBy(p => p.ProductId)
            .ToDictionary(g => g.Key, g => g.GroupBy(p => p.CostingZoneId)
                .Select(z => new ZonePriceDto { ZoneId = z.Key, Price = z.First().Price }).ToList());

        var noDoses = new Dictionary<int, decimal>();
        var rows = products.Select(p =>
        {
            var row = new CostedProductDto
            {
                ProductId = p.Id,
                Description = (p.Description ?? "").Trim(),
                Size = p.Size,
                SkuCode = p.SkuCode?.Trim(),
                Category = string.IsNullOrWhiteSpace(p.CategoryName) ? "Other" : p.CategoryName.Trim(),
                Upp = p.Upp,
                Prices = prices.GetValueOrDefault(p.Id) ?? new List<ZonePriceDto>(),
            };
            if (!costs.TryGetValue(p.Id, out var c)) return row;

            row.Costed = true;
            row.BaseMaterialId = c.BaseMaterialId;
            row.BagsPerPallet = c.BagsPerPallet;
            row.PalletsPerLoad = c.PalletsPerLoad;
            row.BagCost = c.BagCost;
            var kg = doses.GetValueOrDefault(p.Id) ?? noDoses;
            var b = ProductCostCalculator.Calculate(p.Size, c, materials, kg, rates);
            row.Additives = materials.Where(m => m.Kind == CostMaterial.KindAdditive)
                .Select(m => new AdditiveDto
                {
                    MaterialId = m.Id,
                    KgPerCube = kg.GetValueOrDefault(m.Id),
                    Cost = b?.Additives.FirstOrDefault(a => a.MaterialId == m.Id)?.Cost ?? 0,
                })
                .ToList();
            if (b == null) return row;
            row.BaseCost = b.Base;
            row.PalletCost = b.Pallet;
            row.HoodingCost = b.Hooding;
            row.LabourCost = b.Labour;
            row.Total = b.Total;
            return row;
        })
        .OrderBy(r => r.Category).ThenBy(r => r.Description).ThenBy(r => r.Size).ThenBy(r => r.ProductId)
        .ToList();

        return new CostingSheetDto
        {
            Rates = new RatesDto
            {
                PalletCost = rates.PalletCost,
                HoodingCost = rates.HoodingCost,
                LabourHours = rates.LabourHours,
                LabourOperators = rates.LabourOperators,
                LabourRate = rates.LabourRate,
                CbmPerPallet = rates.CbmPerPallet,
                EuroRate = rates.EuroRate,
            },
            Materials = materials.Select(m => new MaterialDto
            {
                Id = m.Id,
                Name = m.Name,
                Kind = m.Kind,
                Price = m.Price,
                PackKg = m.PackKg,
                UnitLabel = m.UnitLabel,
                UsedIn = m.Kind == CostMaterial.KindBase
                    ? costs.Values.Count(c => c.BaseMaterialId == m.Id)
                    : costs.Keys.Count(id => doses.GetValueOrDefault(id)?.GetValueOrDefault(m.Id) > 0),
            }).ToList(),
            Zones = zones,
            Products = rows,
        };
    }

    private static readonly Regex GbZone = new(@"^Z\d", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    // The currency words a zone's secondary description carries, which say nothing a column
    // heading needs ("£ GBP 30 Days" reads as "30 Days").
    private static readonly Regex CurrencyWords = new(@"[£€]|\bGBP\b|\bEuro\b", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static ZoneDto ZoneDto(CostingZone z)
    {
        var description = (z.Description ?? $"Zone #{z.Id}").Trim();
        var secondary = (z.SecondaryDescription ?? "").Trim();
        var both = description + " " + secondary;
        return new ZoneDto
        {
            Id = z.Id,
            Name = description,
            Note = Regex.Replace(CurrencyWords.Replace(secondary, " "), @"\s+", " ").Trim(),
            // IsEuro is null for "both" on some euro zones, so the name is asked as well.
            IsEuro = z.IsEuro == true || both.Contains('€') || both.Contains("euro", StringComparison.OrdinalIgnoreCase),
            Group = GbZone.IsMatch(description) ? "GB"
                : description.StartsWith("NI", StringComparison.OrdinalIgnoreCase) ? "NI"
                : description.StartsWith("ROI", StringComparison.OrdinalIgnoreCase) ? "ROI"
                : "Other",
        };
    }

    private static int GroupOrder(string group) => group switch { "GB" => 0, "NI" => 1, "ROI" => 2, _ => 3 };

    // ---- shapes --------------------------------------------------------------------------

    public class RatesInput
    {
        public decimal? PalletCost { get; set; }
        public decimal? HoodingCost { get; set; }
        public decimal? LabourHours { get; set; }
        public decimal? LabourOperators { get; set; }
        public decimal? LabourRate { get; set; }
        public decimal? CbmPerPallet { get; set; }
        public decimal? EuroRate { get; set; }
    }

    public class MaterialInput
    {
        public decimal Price { get; set; }
    }

    public class ProductCostInput
    {
        public int? BagsPerPallet { get; set; }
        public int? PalletsPerLoad { get; set; }
        public decimal? BagCost { get; set; }
        public int? BaseMaterialId { get; set; }
    }

    public class DoseInput
    {
        public decimal KgPerCube { get; set; }
    }
}

public class CostingSheetDto
{
    public RatesDto Rates { get; set; } = new();
    public List<MaterialDto> Materials { get; set; } = new();
    public List<ZoneDto> Zones { get; set; } = new();
    public List<CostedProductDto> Products { get; set; } = new();
}

public class RatesDto
{
    public decimal PalletCost { get; set; }
    public decimal HoodingCost { get; set; }
    public decimal LabourHours { get; set; }
    public decimal LabourOperators { get; set; }
    public decimal LabourRate { get; set; }
    public decimal CbmPerPallet { get; set; }
    public decimal EuroRate { get; set; }
}

public class MaterialDto
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public byte Kind { get; set; }
    public decimal Price { get; set; }
    public decimal PackKg { get; set; }
    public string UnitLabel { get; set; } = "";
    // How many costed products it goes into.
    public int UsedIn { get; set; }
}

public class ZoneDto
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string Note { get; set; } = "";
    public bool IsEuro { get; set; }
    // GB | NI | ROI | Other — for the screen's zone filter.
    public string Group { get; set; } = "Other";
}

public class ZonePriceDto
{
    public int ZoneId { get; set; }
    public decimal Price { get; set; }
}

public class AdditiveDto
{
    public int MaterialId { get; set; }
    public decimal KgPerCube { get; set; }
    public decimal Cost { get; set; }
}

public class CostedProductDto
{
    public int ProductId { get; set; }
    public string Description { get; set; } = "";
    public int? Size { get; set; }
    public string? SkuCode { get; set; }
    public string Category { get; set; } = "";
    public int Upp { get; set; }
    public bool Costed { get; set; }
    public int? BaseMaterialId { get; set; }
    public int? BagsPerPallet { get; set; }
    public int? PalletsPerLoad { get; set; }
    public decimal? BagCost { get; set; }
    public List<AdditiveDto> Additives { get; set; } = new();
    public decimal? BaseCost { get; set; }
    public decimal? PalletCost { get; set; }
    public decimal? HoodingCost { get; set; }
    public decimal? LabourCost { get; set; }
    // Null while the product is not costed, or cannot be (no bag size).
    public decimal? Total { get; set; }
    public List<ZonePriceDto> Prices { get; set; } = new();
}
