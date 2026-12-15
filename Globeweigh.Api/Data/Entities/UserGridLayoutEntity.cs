using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Globeweigh.Api.Data.Entities;

// dbo.UserGridLayout (Migrations/AddUserGridLayout.sql) — the columns one user has hidden on
// one grid (TauriAdmin's cog > Configure grid). No row = every column shown.
public class UserGridLayoutEntity
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public string GridKey { get; set; } = "";
    public string HiddenColumns { get; set; } = ""; // column keys, comma-separated
    public string? ColumnWidths { get; set; } // JSON {"columnKey": pixels}; null = none resized
    public DateTime? DateChanged { get; set; }

    public class Config : IEntityTypeConfiguration<UserGridLayoutEntity>
    {
        public void Configure(EntityTypeBuilder<UserGridLayoutEntity> b)
        {
            b.ToTable("UserGridLayout");
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasColumnName("id");
            b.Property(e => e.GridKey).HasMaxLength(100);
            b.Property(e => e.DateChanged).HasColumnType("datetime");
            b.HasIndex(e => new { e.UserId, e.GridKey }).IsUnique();
        }
    }
}
