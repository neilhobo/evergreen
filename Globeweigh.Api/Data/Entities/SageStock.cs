using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Globeweigh.Api.Data.Entities;

// One product record from Sage 50's stock list, as the sidecar last read it. A mirror, never
// Sage live: it is what Admin > Sage Link > Products maps Evergreen products against
// (Product.SageStockCode), and what the export pre-test checks a line's stock code with.
// Replaced as a whole on every sync (Services/SageStockMirror.cs). Table created by
// Data/Migrations/AddSageStockMirror.sql.
public class SageStock
{
    public int Id { get; set; }
    public string StockCode { get; set; } = "";            // upper-cased, as Sage keys it
    public string? Description { get; set; }
    public string? NominalCode { get; set; }
    public short TaxCode { get; set; }                      // Sage's T-code number
    public decimal SalesPrice { get; set; }
    public string? UnitOfSale { get; set; }
    public string? Category { get; set; }
    public decimal QtyInStock { get; set; }
    public bool Inactive { get; set; }
    public DateTime FirstSeenUtc { get; set; }
    public DateTime LastSeenUtc { get; set; }

    public class Config : IEntityTypeConfiguration<SageStock>
    {
        public void Configure(EntityTypeBuilder<SageStock> b)
        {
            b.ToTable("SageStock");
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasColumnName("id");
            b.Property(e => e.StockCode).HasMaxLength(30);
            b.Property(e => e.SalesPrice).HasColumnType("decimal(18,4)");
            b.Property(e => e.QtyInStock).HasColumnType("decimal(18,3)");
        }
    }
}
