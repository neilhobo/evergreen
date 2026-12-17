using System.Text.Json;
using Globeweigh.Api.Data;
using Globeweigh.Api.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace Globeweigh.Api.Services;

/// <summary>Turns the draft a deploy shipped into a Draft release in the database.
///
/// <para>deploy-to-evergreen.ps1 writes release-notes-pending.json beside the API (from the
/// repo's release-notes/draft.json, stamped with the build version). The API reads it when it
/// starts and whenever Super Admin > Release notes is opened. A version that is already in
/// dbo.AppRelease is left alone, so the file can sit there for ever and be read any number of
/// times.</para></summary>
public class ReleaseDraftImporter
{
    public const string FileName = "release-notes-pending.json";

    private static readonly string[] Kinds = { "New", "Improved", "Fixed", "Internal" };

    private readonly GbEvergreenContext _db;
    private readonly IWebHostEnvironment _env;
    private readonly ILogger<ReleaseDraftImporter> _log;

    public ReleaseDraftImporter(GbEvergreenContext db, IWebHostEnvironment env, ILogger<ReleaseDraftImporter> log)
    {
        _db = db;
        _env = env;
        _log = log;
    }

    private class PendingFile
    {
        public string? Version { get; set; }
        public List<PendingNote>? Notes { get; set; }
    }

    private class PendingNote
    {
        public string? Kind { get; set; }
        public string? Title { get; set; }
        public string? Body { get; set; }
        public string? Area { get; set; }
        public string? Audience { get; set; }
        public string? Feature { get; set; }
    }

    public static string NormaliseKind(string? kind) =>
        Kinds.FirstOrDefault(k => string.Equals(k, kind?.Trim(), StringComparison.OrdinalIgnoreCase)) ?? "Improved";

    // "everyone" | "admins" | "hidden", as release-notes\draft.json spells it.
    public static byte ParseAudience(string? audience, string kind) =>
        (audience ?? "").Trim().ToLowerInvariant() switch
        {
            "admins" or "admin" => NoteAudience.Admins,
            "hidden" or "internal" => NoteAudience.Hidden,
            "everyone" => NoteAudience.Everyone,
            // Nothing said: internal work stays hidden until someone decides otherwise.
            _ => kind == "Internal" ? NoteAudience.Hidden : NoteAudience.Everyone,
        };

    private static string? Clip(string? s, int max)
    {
        s = s?.Trim();
        if (string.IsNullOrEmpty(s)) return null;
        return s.Length <= max ? s : s[..max];
    }

    /// <summary>Never throws: a bad file or a database that is not ready must not stop the API
    /// starting or the Release notes page opening.</summary>
    public async Task ImportPendingAsync(CancellationToken ct = default)
    {
        try
        {
            var path = Path.Combine(_env.ContentRootPath, FileName);
            if (!File.Exists(path)) return;

            var file = JsonSerializer.Deserialize<PendingFile>(
                await File.ReadAllTextAsync(path, ct),
                new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
            var version = Clip(file?.Version, 40);
            var notes = (file?.Notes ?? new()).Where(n => !string.IsNullOrWhiteSpace(n.Title)).ToList();
            if (version == null || notes.Count == 0) return;
            if (await _db.Set<AppReleaseEntity>().AnyAsync(r => r.Version == version, ct)) return;

            // One transaction: a release left behind without its lines would block the re-import.
            await using var tx = await _db.Database.BeginTransactionAsync(ct);
            var release = new AppReleaseEntity
            {
                Version = version,
                DateCreated = DateTime.Now,
                Status = ReleaseStatus.Draft,
            };
            _db.Add(release);
            await _db.SaveChangesAsync(ct);

            var order = 0;
            foreach (var n in notes)
            {
                var kind = NormaliseKind(n.Kind);
                var audience = ParseAudience(n.Audience, kind);
                _db.Add(new ReleaseNoteEntity
                {
                    ReleaseId = release.Id,
                    SortOrder = order++,
                    Kind = kind,
                    Title = Clip(n.Title, 200)!,
                    Body = Clip(n.Body, 1000),
                    Area = Clip(n.Area, 100),
                    Audience = audience,
                    Feature = Clip(n.Feature, 100),
                });
            }
            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            _log.LogInformation("Release notes: imported draft {Version} with {Count} lines.", version, notes.Count);
        }
        catch (Exception e)
        {
            _log.LogWarning(e, "Release notes: could not import {File}.", FileName);
        }
    }
}
