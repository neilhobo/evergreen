using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Globeweigh.Api.Data.Entities;

// dbo.BagStockEntry — one bag stock take or one delivery of empty bags (see
// Migrations/AddBagStock.sql). DateApplied is when it started to count: a take when it is
// made current, a delivery as soon as it is saved.
public class BagStockEntry
{
    public const string Take = "Take";
    public const string Received = "Received";

    public int Id { get; set; }
    public string EntryType { get; set; } = Take;
    public int? CreatedById { get; set; }
    public DateTime DateCreated { get; set; }
    public DateTime? DateApplied { get; set; }
    public DateTime? DateDeleted { get; set; }

    public class Config : IEntityTypeConfiguration<BagStockEntry>
    {
        public void Configure(EntityTypeBuilder<BagStockEntry> b)
        {
            b.ToTable("BagStockEntry");
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasColumnName("id");
            b.Property(e => e.EntryType).HasMaxLength(10).IsUnicode(false);
            b.Property(e => e.DateCreated).HasColumnType("datetime");
            b.Property(e => e.DateApplied).HasColumnType("datetime");
            b.Property(e => e.DateDeleted).HasColumnType("datetime");
        }
    }
}

// dbo.BagStockEntryItem — one product's bags on an entry: the counted figure on a take,
// the quantity delivered on a delivery.
public class BagStockEntryItem
{
    public int Id { get; set; }
    public int BagStockEntryId { get; set; }
    public int ProductId { get; set; }
    public int Quantity { get; set; }
    // Takes only: the system's count when the take was made current.
    public int? SystemQuantity { get; set; }
    public DateTime DateCreated { get; set; }

    public class Config : IEntityTypeConfiguration<BagStockEntryItem>
    {
        public void Configure(EntityTypeBuilder<BagStockEntryItem> b)
        {
            b.ToTable("BagStockEntryItem");
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasColumnName("id");
            b.Property(e => e.DateCreated).HasColumnType("datetime");
        }
    }
}

// dbo.BagStockNote — a free-text note in the bag history (see Migrations/AddBagStockNote.sql).
// Moves no bags; ProductId is set when the note is about one product.
public class BagStockNote
{
    public int Id { get; set; }
    public string Note { get; set; } = "";
    public int? ProductId { get; set; }
    public int? CreatedById { get; set; }
    public DateTime DateCreated { get; set; }
    public DateTime? DateDeleted { get; set; }

    public class Config : IEntityTypeConfiguration<BagStockNote>
    {
        public void Configure(EntityTypeBuilder<BagStockNote> b)
        {
            b.ToTable("BagStockNote");
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasColumnName("id");
            b.Property(e => e.Note).HasMaxLength(500);
            b.Property(e => e.DateCreated).HasColumnType("datetime");
            b.Property(e => e.DateDeleted).HasColumnType("datetime");
        }
    }
}
