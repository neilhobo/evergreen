using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Globeweigh.Api.Data.Entities;

// Release notes (Migrations/AddReleaseNotes.sql): a draft per deploy, reviewed and published
// from Super Admin > Release notes, read by staff in the What's new panel.

public static class ReleaseStatus
{
    public const byte Draft = 0;      // staff see nothing
    public const byte Published = 1;
    public const byte Skipped = 2;    // a release nobody needs telling about
}

public static class NoteAudience
{
    public const byte Everyone = 0;
    public const byte Admins = 1;     // office admins (eUserRole 1 and 2) and the super-admin
    public const byte Hidden = 2;     // internal: never shown
}

public class AppReleaseEntity
{
    public int Id { get; set; }
    public string Version { get; set; } = "";
    public DateTime DateCreated { get; set; }
    public byte Status { get; set; }
    public DateTime? DatePublished { get; set; }
    public int? PublishedById { get; set; }
    // Who the summary was emailed to on Publish (remembered as the next release's default).
    public string? EmailTo { get; set; }
    public DateTime? DateEmailed { get; set; }

    public class Config : IEntityTypeConfiguration<AppReleaseEntity>
    {
        public void Configure(EntityTypeBuilder<AppReleaseEntity> b)
        {
            b.ToTable("AppRelease");
            b.HasKey(e => e.Id);
            b.Property(e => e.Version).HasMaxLength(40);
            b.Property(e => e.DateCreated).HasColumnType("datetime");
            b.Property(e => e.DatePublished).HasColumnType("datetime");
            b.Property(e => e.DateEmailed).HasColumnType("datetime");
            b.Property(e => e.EmailTo).HasMaxLength(500);
        }
    }
}

public class ReleaseNoteEntity
{
    public int Id { get; set; }
    public int ReleaseId { get; set; }
    public int SortOrder { get; set; }
    // New | Improved | Fixed | Internal
    public string Kind { get; set; } = "";
    public string Title { get; set; } = "";
    public string? Body { get; set; }
    // Where in the app, as the menu names it ("Admin > Staff").
    public string? Area { get; set; }
    public byte Audience { get; set; }
    // The staged feature (dbo.FeatureFlag name) this line sits behind, if any: held until it is on.
    public string? Feature { get; set; }
    // When the line first became readable: at publish, or when its feature was switched on.
    public DateTime? VisibleFrom { get; set; }

    public class Config : IEntityTypeConfiguration<ReleaseNoteEntity>
    {
        public void Configure(EntityTypeBuilder<ReleaseNoteEntity> b)
        {
            b.ToTable("ReleaseNote");
            b.HasKey(e => e.Id);
            b.Property(e => e.Kind).HasMaxLength(20);
            b.Property(e => e.Title).HasMaxLength(200);
            b.Property(e => e.Body).HasMaxLength(1000);
            b.Property(e => e.Area).HasMaxLength(100);
            b.Property(e => e.Feature).HasMaxLength(100);
            b.Property(e => e.VisibleFrom).HasColumnType("datetime");
        }
    }
}

public class ReleaseNoteSeenEntity
{
    public int UserId { get; set; }
    public DateTime SeenAt { get; set; }

    public class Config : IEntityTypeConfiguration<ReleaseNoteSeenEntity>
    {
        public void Configure(EntityTypeBuilder<ReleaseNoteSeenEntity> b)
        {
            b.ToTable("ReleaseNoteSeen");
            b.HasKey(e => e.UserId);
            b.Property(e => e.UserId).ValueGeneratedNever();
            b.Property(e => e.SeenAt).HasColumnType("datetime");
        }
    }
}
