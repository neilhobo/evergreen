using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Globeweigh.Api.Data.Entities;

// What a role gets by default for one configuration (Admin > Staff (Login) > Role Config). A
// missing row = the built-in default. See Migrations/AddGlobeweighRoleConfig.sql.
public class RoleConfigEntity
{
    public int Id { get; set; }
    public int RoleId { get; set; }
    public string ConfigKey { get; set; } = "";
    public bool Enabled { get; set; }

    public class Config : IEntityTypeConfiguration<RoleConfigEntity>
    {
        public void Configure(EntityTypeBuilder<RoleConfigEntity> b)
        {
            b.ToTable("GlobeweighRoleConfig");
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasColumnName("id");
            b.Property(e => e.ConfigKey).HasMaxLength(50);
        }
    }
}
