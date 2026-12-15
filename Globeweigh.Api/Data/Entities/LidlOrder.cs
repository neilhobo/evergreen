using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Globeweigh.Api.Data.Entities;

// Lidl orders (Dispatch > Lidl): the office's Lidl tracker spreadsheet, kept in the system.
// See Data/Migrations/AddLidlOrders.sql and Controllers/LidlController.cs.

// An RDC Lidl is delivered to, tied to the customer + delivery address an order to it is raised
// against. SupplierNo is the four digits its PO numbers start with (2569 Lidl NI, 3641 Lidl
// Ireland), which is how typing a PO number narrows the depot.
public class LidlDepot
{
    public int Id { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string SupplierNo { get; set; } = "";
    public int CustomerId { get; set; }
    public int AddressId { get; set; }
    public int SortOrder { get; set; }

    public class Config : IEntityTypeConfiguration<LidlDepot>
    {
        public void Configure(EntityTypeBuilder<LidlDepot> b)
        {
            b.ToTable("LidlDepot");
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasColumnName("id");
        }
    }
}

// A repeat order line: one product, a full load of it, to a fixed few depots. Each is a
// sub-tab of the Lidl tab.
public class LidlLine
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    // 0 until the office picks the product in Setup; no order can be made on the line before.
    public int ProductId { get; set; }
    public string? LidlProductNo { get; set; }
    public int Pallets { get; set; } = 30;
    // LidlDepot codes, comma separated ("NUT,NEW").
    public string DepotCodes { get; set; } = "";
    public int SortOrder { get; set; }
    public DateTime? DateDeleted { get; set; }

    public string[] DepotCodeList() =>
        DepotCodes.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    public class Config : IEntityTypeConfiguration<LidlLine>
    {
        public void Configure(EntityTypeBuilder<LidlLine> b)
        {
            b.ToTable("LidlLine");
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasColumnName("id");
            b.Property(e => e.DateDeleted).HasColumnType("datetime");
        }
    }
}

// The tracker row beside a DispatchOrder: what only Lidl needs. The PO number, the haulier and
// everything about loading stay on the order and its load; nothing is held twice.
public class LidlOrder
{
    public int Id { get; set; }
    public int DispatchOrderId { get; set; }
    public int LidlLineId { get; set; }
    public int LidlDepotId { get; set; }
    // Lidl's number for the product on THIS order: the line's, unless the PO said otherwise
    // (the bark has gone out under two numbers).
    public string? LidlProductNo { get; set; }
    // The Sage invoice raised ahead of delivery. Typed in until the Sage sidecar can raise it.
    public string? InvoiceNo { get; set; }
    // The slot booked on Lidl's DC Transport Planner, and the reference it gives back.
    public DateTime? SlotDate { get; set; }
    public string? SlotTime { get; set; }
    public string? TsmReference { get; set; }
    // Free text, as the spreadsheet has it ("No", "Bark", "Above", "9, 12 & 3").
    public string? Linked { get; set; }
    public bool PaperworkReturned { get; set; }
    public int CreatedById { get; set; }
    public DateTime DateCreated { get; set; }

    public class Config : IEntityTypeConfiguration<LidlOrder>
    {
        public void Configure(EntityTypeBuilder<LidlOrder> b)
        {
            b.ToTable("LidlOrder");
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasColumnName("id");
            b.Property(e => e.SlotDate).HasColumnType("date");
            b.Property(e => e.DateCreated).HasColumnType("datetime");
        }
    }
}
