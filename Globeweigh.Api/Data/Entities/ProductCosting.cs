using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Globeweigh.Api.Data.Entities;

// Product costing (Migrations/AddProductCosting.sql): what a bag costs to make. Four tables,
// all audited under one trail (Data/Auditing/AuditedEntities.cs, "ProductCosting"); the sums are
// Services/ProductCostCalculator.cs.

// dbo.CostMaterial — a raw material and its price.
public class CostMaterial
{
    /// <summary>The raw material a product is made of (peat, bark), priced per CBM.</summary>
    public const byte KindBase = 0;
    /// <summary>An additive, priced per pack and dosed in kg per cube.</summary>
    public const byte KindAdditive = 1;

    public int Id { get; set; }
    public string Name { get; set; } = "";
    public byte Kind { get; set; }
    public decimal Price { get; set; }
    // kg in the pack the price is for; 1 where the price is already per CBM / per cube.
    public decimal PackKg { get; set; } = 1;
    public string UnitLabel { get; set; } = "";
    // The workbook's potassium nitrate sum: price per kg DIVIDED by kg per cube.
    public bool DoseDivides { get; set; }
    public int SortOrder { get; set; }
    public DateTime? DateDeleted { get; set; }

    public class Config : IEntityTypeConfiguration<CostMaterial>
    {
        public void Configure(EntityTypeBuilder<CostMaterial> b)
        {
            b.ToTable("CostMaterial");
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasColumnName("id");
            b.Property(e => e.Price).HasColumnType("decimal(18,4)");
            b.Property(e => e.PackKg).HasColumnType("decimal(18,3)");
            b.Property(e => e.DateDeleted).HasColumnType("datetime");
        }
    }
}

// dbo.CostRates — the one row (id 1) of costs every product shares.
public class CostRates
{
    public const int TheRow = 1;

    public int Id { get; set; }
    public decimal PalletCost { get; set; }
    public decimal HoodingCost { get; set; }
    public decimal LabourHours { get; set; }
    public decimal LabourOperators { get; set; }
    public decimal LabourRate { get; set; }
    public decimal CbmPerPallet { get; set; }
    public decimal EuroRate { get; set; }

    public class Config : IEntityTypeConfiguration<CostRates>
    {
        public void Configure(EntityTypeBuilder<CostRates> b)
        {
            b.ToTable("CostRates");
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasColumnName("id").ValueGeneratedNever();
            b.Property(e => e.PalletCost).HasColumnType("decimal(18,4)");
            b.Property(e => e.HoodingCost).HasColumnType("decimal(18,4)");
            b.Property(e => e.LabourHours).HasColumnType("decimal(18,2)");
            b.Property(e => e.LabourOperators).HasColumnType("decimal(18,2)");
            b.Property(e => e.LabourRate).HasColumnType("decimal(18,4)");
            b.Property(e => e.CbmPerPallet).HasColumnType("decimal(18,3)");
            b.Property(e => e.EuroRate).HasColumnType("decimal(18,4)");
        }
    }
}

// dbo.ProductCost — one row per costed product. A product with no row is not costed.
public class ProductCost
{
    public int Id { get; set; }
    public int ProductId { get; set; }
    public int BaseMaterialId { get; set; }
    public int BagsPerPallet { get; set; }
    public int PalletsPerLoad { get; set; }
    public decimal BagCost { get; set; }

    public class Config : IEntityTypeConfiguration<ProductCost>
    {
        public void Configure(EntityTypeBuilder<ProductCost> b)
        {
            b.ToTable("ProductCost");
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasColumnName("id");
            b.Property(e => e.BagCost).HasColumnType("decimal(18,5)");
            b.HasIndex(e => e.ProductId).IsUnique();
        }
    }
}

// dbo.ProductCostMaterial — kg of one additive in a cube of one product. 0 = not in it.
public class ProductCostMaterial
{
    public int Id { get; set; }
    public int ProductId { get; set; }
    public int MaterialId { get; set; }
    public decimal KgPerCube { get; set; }

    public class Config : IEntityTypeConfiguration<ProductCostMaterial>
    {
        public void Configure(EntityTypeBuilder<ProductCostMaterial> b)
        {
            b.ToTable("ProductCostMaterial");
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasColumnName("id");
            b.Property(e => e.KgPerCube).HasColumnType("decimal(18,3)");
            b.HasIndex(e => new { e.ProductId, e.MaterialId }).IsUnique();
        }
    }
}
