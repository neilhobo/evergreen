using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Globeweigh.Api.Data.Entities;

// Where a category sits on the Admin > Sage Link > Products grid (the settings cog). Table
// created by Data/Migrations/AddSageMappingHidden.sql.
public class SageMappingCategoryOrder
{
    public int CategoryId { get; set; }
    public int SortOrder { get; set; }

    public class Config : IEntityTypeConfiguration<SageMappingCategoryOrder>
    {
        public void Configure(EntityTypeBuilder<SageMappingCategoryOrder> b)
        {
            b.ToTable("SageMappingCategoryOrder");
            b.HasKey(e => e.CategoryId);
            b.Property(e => e.CategoryId).ValueGeneratedNever();
        }
    }
}

// A product, or a whole product category, hidden from Admin > Sage Link > Products so the
// mapping list stays tidy. Only that list reads it: the product and its exports are untouched,
// and deleting the row restores it. Same migration.
public class SageMappingHidden
{
    public int Id { get; set; }
    public string Kind { get; set; } = "";                  // Product | Category
    public int RefId { get; set; }                          // Product.id or the category id
    public int? HiddenById { get; set; }
    public DateTime HiddenUtc { get; set; }

    public const string Product = "Product";
    public const string Category = "Category";

    public class Config : IEntityTypeConfiguration<SageMappingHidden>
    {
        public void Configure(EntityTypeBuilder<SageMappingHidden> b)
        {
            b.ToTable("SageMappingHidden");
            b.HasKey(e => e.Id);
            b.Property(e => e.Id).HasColumnName("id");
            b.Property(e => e.Kind).HasMaxLength(10);
        }
    }
}
