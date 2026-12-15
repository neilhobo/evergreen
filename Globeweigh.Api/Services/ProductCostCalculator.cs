using Globeweigh.Api.Data.Entities;

namespace Globeweigh.Api.Services;

/// <summary>What one bag of a product costs to make. The sums are Evergreen's "Product Pricing
/// Structure Nov 2026" workbook, line for line, and agree with it to the penny — including its
/// two oddities, both marked below, which are kept until Evergreen say otherwise.</summary>
public static class ProductCostCalculator
{
    public sealed record Line(int? MaterialId, decimal KgPerCube, decimal Cost);

    public sealed record Breakdown(
        decimal Base, IReadOnlyList<Line> Additives, decimal Bag, decimal Pallet, decimal Hooding, decimal Labour)
    {
        public decimal Total => Base + Additives.Sum(a => a.Cost) + Bag + Pallet + Hooding + Labour;
    }

    /// <summary>Null when the product cannot be costed: no bag size, or nothing on a pallet.</summary>
    public static Breakdown? Calculate(
        int? litres,
        ProductCost cost,
        IReadOnlyList<CostMaterial> materials,
        IReadOnlyDictionary<int, decimal> kgPerCube,
        CostRates rates)
    {
        if (litres is not > 0 || cost.BagsPerPallet <= 0 || cost.PalletsPerLoad <= 0) return null;

        var bagsPerCube = 1000m / litres.Value;
        decimal bagsPerPallet = cost.BagsPerPallet;
        decimal bagsPerLoad = bagsPerPallet * cost.PalletsPerLoad;

        // Raw material: a pallet's worth of it, shared across the bags on the pallet.
        var baseMaterial = materials.FirstOrDefault(m => m.Id == cost.BaseMaterialId);
        var baseCost = (baseMaterial?.Price ?? 0) * rates.CbmPerPallet / bagsPerPallet;

        var additives = new List<Line>();
        foreach (var m in materials.Where(m => m.Kind == CostMaterial.KindAdditive))
        {
            var kg = kgPerCube.GetValueOrDefault(m.Id);
            var perKg = m.PackKg > 0 ? m.Price / m.PackKg : 0;
            // ODDITY 1 (potassium nitrate): the workbook divides the price per kg by the kg per
            // cube where every other additive multiplies.
            var perCube = kg <= 0 ? 0 : m.DoseDivides ? perKg / kg : perKg * kg;
            additives.Add(new Line(m.Id, kg, perCube / bagsPerCube));
        }

        var pallet = rates.PalletCost / bagsPerPallet;
        // ODDITY 2 (hooding): headed "per pallet" in the workbook but divided by the pallets on a
        // load as well as the bags on a pallet.
        var hooding = rates.HoodingCost / cost.PalletsPerLoad / bagsPerPallet;
        var labour = rates.LabourHours * rates.LabourOperators * rates.LabourRate / bagsPerLoad;

        return new Breakdown(baseCost, additives, cost.BagCost, pallet, hooding, labour);
    }
}
