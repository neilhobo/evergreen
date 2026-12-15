using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Globeweigh.Api.Data.Entities;

// Keyed entity for dbo.StockTake — one stock take (see Migrations/AddStockTakeTables.sql).
// A legacy table reused by the TauriAdmin Stock module: DateCompleted /
// DateMadeCurrentStock / DateDeleted drive the later "Make Current Stock" flow.
public class StockTake
{
    public int Id { get; set; }
    public int? CreatedById { get; set; }
    // The area this take covers (dbo.StockLocation); null on takes saved before locations
    // existed. For transfers this is the DESTINATION location.
    public int? LocationId { get; set; }
    // Stock transfer (see Migrations/AddStockTransfer.sql): IsTransfer=1 rows move the
    // item counts FromLocationId -> LocationId; they never get DateMadeCurrentStock.
    public bool IsTransfer { get; set; }
    public int? FromLocationId { get; set; }
    // How a made-current take counts (see Migrations/AddStockTakeIsPartial.sql): true = it
    // set only the products listed on it; false = a legacy full snapshot of its location,
    // where a product not on the take had no stock there. Stamped true by Make Current.
    public bool IsPartial { get; set; }
    public DateTime DateCreated { get; set; }
    public DateTime? DateCompleted { get; set; }
    public DateTime? DateMadeCurrentStock { get; set; }
    public DateTime? DateDeleted { get; set; }
    // What making the take current did to the pallet list (Migrations/AddStockTakeReport.sql);
    // null on takes made current before these were recorded.
    public int? MarkedOut { get; set; }
    public int? BroughtBack { get; set; }
    public int? PalletsCreated { get; set; }

    public class Config : IEntityTypeConfiguration<StockTake>
    {
        public void Configure(EntityTypeBuilder<StockTake> b)
        {
            b.ToTable("StockTake");
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasColumnName("id");
        }
    }
}

// Keyed entity for dbo.StockTakeItem — one counted product within a stock take.
// Counts only, never pallet identity: stock is depleted oldest-first by product.
public class StockTakeItem
{
    public int Id { get; set; }
    public int StockTakeId { get; set; }
    public int ProductId { get; set; }
    public int PalletCount { get; set; }
    public DateTime DateCreated { get; set; }
    // Pallets the take's location held of this product when the take was made current
    // (the stock take report's "system before"); null until then, and on older takes.
    public int? SystemCount { get; set; }
    // A 0 line added by "Zero all other products": the product was not counted.
    public bool NotCounted { get; set; }

    public class Config : IEntityTypeConfiguration<StockTakeItem>
    {
        public void Configure(EntityTypeBuilder<StockTakeItem> b)
        {
            b.ToTable("StockTakeItem");
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasColumnName("id");
        }
    }
}
