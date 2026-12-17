using System.Net;
using System.Text;
using Globeweigh.Api.Auth;
using Globeweigh.Api.Data;
using Globeweigh.Api.Data.Entities;
using Globeweigh.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Globeweigh.Api.Controllers;

/// <summary>Release notes: draft, review, publish.
///
/// <para>A deploy leaves a Draft (ReleaseDraftImporter). Nobody but the super-admin sees it
/// until it is published from Super Admin > Release notes, where each line gets its wording
/// and its audience. Staff read published lines in the What's new panel.</para>
///
/// <para>A line is readable by a user when its release is Published, it is not Hidden, the
/// user is in its audience, and the staged feature it sits behind (if any) is switched on.
/// VisibleFrom is stamped the moment the first three become true together with the flag
/// (StampVisible here, and FeaturesController.Set for a flag switched on later), and "new to
/// you" is VisibleFrom after the user last closed the panel.</para></summary>
[ApiController]
[Authorize]
[Route("api/release-notes")]
public class ReleaseNotesController : ControllerBase
{
    // eUserRole: GlobeweighAdmin 1, OfficeAdmin 2 — who the "Admins" audience is.
    private static readonly int[] AdminRoles = { 1, 2 };
    // How many releases the panel lists when it is opened from the sidebar.
    private const int RecentReleases = 5;

    private readonly GbEvergreenContext _db;
    private readonly EmailSender _email;
    private readonly ReleaseDraftImporter _importer;
    private readonly IWebHostEnvironment _env;
    private readonly ILogger<ReleaseNotesController> _log;

    public ReleaseNotesController(
        GbEvergreenContext db, EmailSender email, ReleaseDraftImporter importer,
        IWebHostEnvironment env, ILogger<ReleaseNotesController> log)
    {
        _env = env;
        _db = db;
        _email = email;
        _importer = importer;
        _log = log;
    }

    // ---- what staff read ---------------------------------------------------------------------

    public record NoteDto(int Id, string Kind, string Title, string? Body, string? Area, bool AdminsOnly);
    public record ReleaseDto(int Id, string Version, DateTime? DatePublished, List<NoteDto> Notes);
    public record WhatsNewDto(List<ReleaseDto> Unseen, bool HasAny);

    private async Task<bool> IsAdminAudienceAsync(CancellationToken ct)
    {
        if (await this.IsSuperAdminAsync(_db, ct)) return true;
        var id = this.GetUserId();
        return await _db.GlobeweighUsers.AsNoTracking()
                .AnyAsync(u => u.Id == id && u.DateDeleted == null && AdminRoles.Contains(u.RoleId), ct)
            || await _db.Set<UserRoleEntity>().AsNoTracking()
                .AnyAsync(r => r.UserId == id && AdminRoles.Contains(r.RoleId), ct);
    }

    private async Task<HashSet<string>> FlagsOnAsync(CancellationToken ct) =>
        (await _db.Set<FeatureFlagEntity>().AsNoTracking()
            .Where(f => f.Enabled).Select(f => f.Name).ToListAsync(ct))
        .ToHashSet(StringComparer.OrdinalIgnoreCase);

    private static int KindRank(string kind) => kind switch { "New" => 0, "Improved" => 1, "Fixed" => 2, _ => 3 };

    // Every line the signed-in user may read, newest release first. The whole history is a few
    // hundred short rows at most, so it is filtered in memory.
    private async Task<List<(AppReleaseEntity Release, ReleaseNoteEntity Note)>> ReadableAsync(CancellationToken ct)
    {
        var admin = await IsAdminAudienceAsync(ct);
        var flagsOn = await FlagsOnAsync(ct);
        var rows = await (from n in _db.Set<ReleaseNoteEntity>().AsNoTracking()
                          join r in _db.Set<AppReleaseEntity>().AsNoTracking() on n.ReleaseId equals r.Id
                          where r.Status == ReleaseStatus.Published
                                && n.Audience != NoteAudience.Hidden
                                && n.VisibleFrom != null
                          select new { r, n }).ToListAsync(ct);
        return rows
            .Where(x => admin || x.n.Audience == NoteAudience.Everyone)
            .Where(x => x.n.Feature == null || flagsOn.Contains(x.n.Feature))
            .Select(x => (x.r, x.n))
            .ToList();
    }

    private static List<ReleaseDto> Group(IEnumerable<(AppReleaseEntity Release, ReleaseNoteEntity Note)> rows) =>
        rows.GroupBy(x => x.Release.Id)
            .Select(g => new ReleaseDto(
                g.Key, g.First().Release.Version, g.First().Release.DatePublished,
                g.Select(x => x.Note)
                    .OrderBy(n => KindRank(n.Kind)).ThenBy(n => n.SortOrder).ThenBy(n => n.Id)
                    .Select(n => new NoteDto(n.Id, n.Kind, n.Title, n.Body, n.Area, n.Audience == NoteAudience.Admins))
                    .ToList()))
            .OrderByDescending(r => r.DatePublished)
            .ToList();

    /// <summary>What the panel opens with by itself: the lines that became readable since this
    /// user last closed it. Someone who has never closed it gets the latest release only, not
    /// the whole history.</summary>
    [HttpGet("whats-new")]
    public async Task<ActionResult<WhatsNewDto>> WhatsNew(CancellationToken ct = default)
    {
        var readable = await ReadableAsync(ct);
        if (readable.Count == 0) return new WhatsNewDto(new(), false);

        var id = this.GetUserId();
        var seen = await _db.Set<ReleaseNoteSeenEntity>().AsNoTracking()
            .Where(s => s.UserId == id).Select(s => (DateTime?)s.SeenAt).FirstOrDefaultAsync(ct);

        List<ReleaseDto> unseen;
        if (seen == null)
            unseen = Group(readable).Take(1).ToList();
        else
            unseen = Group(readable.Where(x => x.Note.VisibleFrom > seen));
        return new WhatsNewDto(unseen, true);
    }

    public record RecentDto(List<ReleaseDto> Releases, bool HasMore);

    /// <summary>The newest releases, for the panel opened from the sidebar: the last few to
    /// begin with, more each time Show older asks for a bigger take.</summary>
    [HttpGet("recent")]
    public async Task<ActionResult<RecentDto>> Recent(int take = RecentReleases, CancellationToken ct = default)
    {
        take = Math.Clamp(take, 1, 500);
        var all = Group(await ReadableAsync(ct));
        return new RecentDto(all.Take(take).ToList(), all.Count > take);
    }

    /// <summary>The user closed the panel: nothing readable before now is new to them again.</summary>
    [HttpPost("seen")]
    public async Task<IActionResult> Seen(CancellationToken ct = default)
    {
        var id = this.GetUserId();
        if (id == 0) return Unauthorized();
        var row = await _db.Set<ReleaseNoteSeenEntity>().FirstOrDefaultAsync(s => s.UserId == id, ct);
        if (row == null)
        {
            row = new ReleaseNoteSeenEntity { UserId = id };
            _db.Add(row);
        }
        row.SeenAt = DateTime.Now;
        await _db.SaveChangesAsync(ct);
        return NoContent();
    }

    // ---- Super Admin > Release notes ---------------------------------------------------------

    public record AdminNoteDto(
        int Id, int SortOrder, string Kind, string Title, string? Body, string? Area,
        byte Audience, string? Feature, DateTime? VisibleFrom);
    public record AdminReleaseDto(
        int Id, string Version, byte Status, DateTime DateCreated, DateTime? DatePublished,
        string? EmailTo, DateTime? DateEmailed, List<AdminNoteDto> Notes);
    public record AdminReleaseRow(int Id, string Version, byte Status, DateTime DateCreated, int NoteCount);
    public record AdminListDto(List<AdminReleaseRow> Releases, string? DefaultEmailTo);

    private static AdminNoteDto ToDto(ReleaseNoteEntity n) =>
        new(n.Id, n.SortOrder, n.Kind, n.Title, n.Body, n.Area, n.Audience, n.Feature, n.VisibleFrom);

    private async Task<AdminReleaseDto?> LoadAsync(int id, CancellationToken ct)
    {
        var r = await _db.Set<AppReleaseEntity>().AsNoTracking().FirstOrDefaultAsync(x => x.Id == id, ct);
        if (r == null) return null;
        var notes = await _db.Set<ReleaseNoteEntity>().AsNoTracking()
            .Where(n => n.ReleaseId == id).OrderBy(n => n.SortOrder).ThenBy(n => n.Id).ToListAsync(ct);
        return new AdminReleaseDto(
            r.Id, r.Version, r.Status, r.DateCreated, r.DatePublished, r.EmailTo, r.DateEmailed,
            notes.Select(ToDto).ToList());
    }

    // Stamp the lines of a PUBLISHED release that are readable now and were not before.
    private static void StampVisible(AppReleaseEntity release, IEnumerable<ReleaseNoteEntity> notes, HashSet<string> flagsOn)
    {
        if (release.Status != ReleaseStatus.Published) return;
        foreach (var n in notes)
        {
            if (n.VisibleFrom != null || n.Audience == NoteAudience.Hidden) continue;
            if (n.Feature != null && !flagsOn.Contains(n.Feature)) continue;
            n.VisibleFrom = DateTime.Now;
        }
    }

    /// <summary>Every release, newest first. Also picks up a draft the last deploy left.</summary>
    [HttpGet("admin")]
    public async Task<ActionResult<AdminListDto>> AdminList(CancellationToken ct = default)
    {
        if (!await this.IsSuperAdminAsync(_db, ct)) return Forbid();
        await _importer.ImportPendingAsync(ct);

        var releases = await _db.Set<AppReleaseEntity>().AsNoTracking()
            .OrderByDescending(r => r.DateCreated).ThenByDescending(r => r.Id)
            .Select(r => new AdminReleaseRow(
                r.Id, r.Version, r.Status, r.DateCreated,
                _db.Set<ReleaseNoteEntity>().Count(n => n.ReleaseId == r.Id)))
            .ToListAsync(ct);
        var emailTo = await _db.Set<AppReleaseEntity>().AsNoTracking()
            .Where(r => r.EmailTo != null && r.EmailTo != "")
            .OrderByDescending(r => r.DatePublished).Select(r => r.EmailTo).FirstOrDefaultAsync(ct);
        return new AdminListDto(releases, emailTo);
    }

    [HttpGet("admin/{id:int}")]
    public async Task<ActionResult<AdminReleaseDto>> AdminGet(int id, CancellationToken ct = default)
    {
        if (!await this.IsSuperAdminAsync(_db, ct)) return Forbid();
        var dto = await LoadAsync(id, ct);
        return dto == null ? NotFound() : dto;
    }

    public class NoteInput
    {
        public string? Kind { get; set; }
        public string? Title { get; set; }
        public string? Body { get; set; }
        public string? Area { get; set; }
        public byte Audience { get; set; }
        public string? Feature { get; set; }
    }

    private static string? Clean(string? s, int max)
    {
        s = s?.Trim();
        if (string.IsNullOrEmpty(s)) return null;
        return s.Length <= max ? s : s[..max];
    }

    private static string? Apply(ReleaseNoteEntity n, NoteInput input)
    {
        var title = Clean(input.Title, 200);
        if (title == null) return "A line needs a title.";
        if (input.Audience > NoteAudience.Hidden) return "Unknown audience.";
        n.Kind = ReleaseDraftImporter.NormaliseKind(input.Kind);
        n.Title = title;
        n.Body = Clean(input.Body, 1000);
        n.Area = Clean(input.Area, 100);
        n.Audience = input.Audience;
        n.Feature = Clean(input.Feature, 100);
        return null;
    }

    /// <summary>Add a line by hand.</summary>
    [HttpPost("admin/{id:int}/notes")]
    public async Task<ActionResult<AdminReleaseDto>> AddNote(int id, [FromBody] NoteInput input, CancellationToken ct = default)
    {
        if (!await this.IsSuperAdminAsync(_db, ct)) return Forbid();
        var release = await _db.Set<AppReleaseEntity>().FirstOrDefaultAsync(r => r.Id == id, ct);
        if (release == null) return NotFound();

        var note = new ReleaseNoteEntity
        {
            ReleaseId = id,
            SortOrder = (await _db.Set<ReleaseNoteEntity>().Where(n => n.ReleaseId == id)
                .Select(n => (int?)n.SortOrder).MaxAsync(ct) ?? -1) + 1,
        };
        var problem = Apply(note, input);
        if (problem != null) return BadRequest(new { message = problem });
        StampVisible(release, new[] { note }, await FlagsOnAsync(ct));
        _db.Add(note);
        await _db.SaveChangesAsync(ct);
        return (await LoadAsync(id, ct))!;
    }

    /// <summary>Change a line's wording, audience or the feature it is held behind.</summary>
    [HttpPut("admin/notes/{noteId:int}")]
    public async Task<ActionResult<AdminReleaseDto>> UpdateNote(int noteId, [FromBody] NoteInput input, CancellationToken ct = default)
    {
        if (!await this.IsSuperAdminAsync(_db, ct)) return Forbid();
        var note = await _db.Set<ReleaseNoteEntity>().FirstOrDefaultAsync(n => n.Id == noteId, ct);
        if (note == null) return NotFound();
        var release = await _db.Set<AppReleaseEntity>().FirstAsync(r => r.Id == note.ReleaseId, ct);

        var problem = Apply(note, input);
        if (problem != null) return BadRequest(new { message = problem });
        StampVisible(release, new[] { note }, await FlagsOnAsync(ct));
        await _db.SaveChangesAsync(ct);
        return (await LoadAsync(release.Id, ct))!;
    }

    [HttpPost("admin/notes/{noteId:int}/delete")]
    public async Task<ActionResult<AdminReleaseDto>> DeleteNote(int noteId, CancellationToken ct = default)
    {
        if (!await this.IsSuperAdminAsync(_db, ct)) return Forbid();
        var note = await _db.Set<ReleaseNoteEntity>().FirstOrDefaultAsync(n => n.Id == noteId, ct);
        if (note == null) return NotFound();
        var releaseId = note.ReleaseId;
        _db.Remove(note);
        await _db.SaveChangesAsync(ct);
        return (await LoadAsync(releaseId, ct))!;
    }

    public class PublishInput
    {
        /// <summary>Addresses to email the summary to (comma or semicolon separated); empty = no email.</summary>
        public string? EmailTo { get; set; }
    }

    public record PublishResult(AdminReleaseDto Release, string? EmailError);

    /// <summary>Make the release readable. Lines behind a switched-off feature stay held and
    /// appear by themselves when it is switched on. The email is sent after the publish is
    /// saved, so a mail failure is reported without undoing it.</summary>
    [HttpPost("admin/{id:int}/publish")]
    public async Task<ActionResult<PublishResult>> Publish(int id, [FromBody] PublishInput input, CancellationToken ct = default)
    {
        if (!await this.IsSuperAdminAsync(_db, ct)) return Forbid();
        var release = await _db.Set<AppReleaseEntity>().FirstOrDefaultAsync(r => r.Id == id, ct);
        if (release == null) return NotFound();
        var notes = await _db.Set<ReleaseNoteEntity>().Where(n => n.ReleaseId == id).ToListAsync(ct);

        var to = (input.EmailTo ?? "")
            .Split(new[] { ',', ';', ' ', '\n', '\r' }, StringSplitOptions.RemoveEmptyEntries)
            .Select(a => a.Trim()).Where(a => a.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        if (to.Any(a => !a.Contains('@')))
            return BadRequest(new { message = "One of the email addresses does not look right." });

        release.Status = ReleaseStatus.Published;
        release.DatePublished = DateTime.Now;
        release.PublishedById = this.GetUserId();
        var flagsOn = await FlagsOnAsync(ct);
        StampVisible(release, notes, flagsOn);
        await _db.SaveChangesAsync(ct);

        string? emailError = null;
        if (to.Count > 0)
        {
            // What goes in the email: everything readable today, admins' lines included (it
            // goes to the people who run the office). Held and hidden lines stay out.
            var lines = notes.Where(n => n.VisibleFrom != null && n.Audience != NoteAudience.Hidden)
                .Where(n => n.Feature == null || flagsOn.Contains(n.Feature))
                .OrderBy(n => KindRank(n.Kind)).ThenBy(n => n.SortOrder).ToList();
            if (lines.Count == 0)
            {
                emailError = "Nothing to email: every line is hidden or held.";
            }
            else
            {
                try
                {
                    var (subject, html, text) = ComposeEmail(release, lines);
                    await _email.SendHtmlAsync(to, subject, html, text, null, ct);
                    release.EmailTo = string.Join("; ", to);
                    release.DateEmailed = DateTime.Now;
                    await _db.SaveChangesAsync(ct);
                }
                catch (Exception e)
                {
                    _log.LogWarning(e, "Release notes: email for {Version} failed.", release.Version);
                    emailError = "Published, but the email was not sent: " + EmailSender.Describe(e);
                }
            }
        }
        return new PublishResult((await LoadAsync(id, ct))!, emailError);
    }

    private static (string Subject, string Html, string Text) ComposeEmail(
        AppReleaseEntity release, List<ReleaseNoteEntity> lines)
    {
        var date = (release.DatePublished ?? DateTime.Now).ToString("d MMMM yyyy");
        var subject = $"Evergreen system update: {date}";
        var html = new StringBuilder();
        var text = new StringBuilder();
        html.Append("<div style=\"font-family:Calibri,Arial,sans-serif;font-size:11pt;color:#111\">");
        html.Append($"<p style=\"margin:0 0 8px\">The Evergreen system was updated on {WebUtility.HtmlEncode(date)}. What changed:</p>");
        text.AppendLine($"The Evergreen system was updated on {date}. What changed:").AppendLine();
        foreach (var group in lines.GroupBy(n => n.Kind))
        {
            html.Append($"<p style=\"margin:10px 0 2px\"><b>{WebUtility.HtmlEncode(group.Key)}</b></p><ul style=\"margin:0\">");
            text.AppendLine(group.Key.ToUpperInvariant());
            foreach (var n in group)
            {
                html.Append($"<li><b>{WebUtility.HtmlEncode(n.Title)}</b>");
                if (n.Area != null) html.Append($" ({WebUtility.HtmlEncode(n.Area)})");
                if (n.Body != null) html.Append($"<br>{WebUtility.HtmlEncode(n.Body)}");
                html.Append("</li>");
                text.Append("- ").Append(n.Title);
                if (n.Area != null) text.Append($" ({n.Area})");
                text.AppendLine();
                if (n.Body != null) text.Append("  ").AppendLine(n.Body);
            }
            html.Append("</ul>");
            text.AppendLine();
        }
        html.Append("<p style=\"margin:10px 0 0\">The same list is under What's new at the bottom of the menu.</p></div>");
        text.AppendLine("The same list is under What's new at the bottom of the menu.");
        return (subject, html.ToString(), text.ToString());
    }

    /// <summary>Draft, Published or Skipped, set directly: Skip a release nobody needs telling
    /// about, or pull a published one back to Draft to fix it.</summary>
    [HttpPost("admin/{id:int}/status/{status:int}")]
    public async Task<ActionResult<AdminReleaseDto>> SetStatus(int id, int status, CancellationToken ct = default)
    {
        if (!await this.IsSuperAdminAsync(_db, ct)) return Forbid();
        // Publishing has its own endpoint (it stamps the lines and may send the email).
        if (status != ReleaseStatus.Draft && status != ReleaseStatus.Skipped)
            return BadRequest(new { message = "Unknown status." });
        var release = await _db.Set<AppReleaseEntity>().FirstOrDefaultAsync(r => r.Id == id, ct);
        if (release == null) return NotFound();
        release.Status = (byte)status;
        release.DatePublished = null;
        await _db.SaveChangesAsync(ct);
        return (await LoadAsync(id, ct))!;
    }

    // ---- dev PC only: what the NEXT release would say ------------------------------------------

    public record UnreleasedFile(string Path, int Added, int Removed);
    public record UnreleasedNote(string Kind, string Title, string? Body, string? Area, byte Audience, string? Feature);
    public record UnreleasedDto(
        // When the last deploy was recorded; null = none yet, so Files is only uncommitted work.
        DateTime? LastDeploy, List<UnreleasedFile> Files, string? FilesError,
        // release-notes\draft.json as it stands; null = not written yet.
        List<UnreleasedNote>? Draft, string? DraftError, DateTime? DraftModified);

    private class DraftFile
    {
        public List<DraftNote>? Notes { get; set; }
    }

    private class DraftNote
    {
        public string? Kind { get; set; }
        public string? Title { get; set; }
        public string? Body { get; set; }
        public string? Area { get; set; }
        public string? Audience { get; set; }
        public string? Feature { get; set; }
    }

    // The checkout this API is running from: the folder above it that holds release-notes\.
    private string? RepoRoot()
    {
        for (var dir = new DirectoryInfo(_env.ContentRootPath); dir != null; dir = dir.Parent)
            if (System.IO.File.Exists(Path.Combine(dir.FullName, "release-notes", "release-notes.ps1")))
                return dir.FullName;
        return null;
    }

    /// <summary>Super Admin > Release notes > Unreleased changes, under dev:full only: the files
    /// changed since the last deploy and the draft written for the next one, to preview before a
    /// dist. Read-only: the draft is release-notes\draft.json and is written in the repo. 404
    /// anywhere but a Development API running from a checkout, which is how the UI knows not
    /// to offer it.</summary>
    [HttpGet("admin/unreleased")]
    public async Task<ActionResult<UnreleasedDto>> Unreleased(CancellationToken ct = default)
    {
        if (!_env.IsDevelopment()) return NotFound();
        if (!await this.IsSuperAdminAsync(_db, ct)) return Forbid();
        var repo = RepoRoot();
        if (repo == null) return NotFound();

        // 1. What changed: the deploy script's own comparison, so both always agree.
        DateTime? lastDeploy = null;
        var files = new List<UnreleasedFile>();
        string? filesError = null;
        try
        {
            var psi = new System.Diagnostics.ProcessStartInfo("powershell.exe")
            {
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true,
                WorkingDirectory = repo,
            };
            foreach (var a in new[] { "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                         Path.Combine(repo, "release-notes", "release-notes.ps1"), "-NumStat" })
                psi.ArgumentList.Add(a);
            using var p = System.Diagnostics.Process.Start(psi)!;
            var stderr = p.StandardError.ReadToEndAsync(ct);
            var stdout = await p.StandardOutput.ReadToEndAsync(ct);
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(90));
            await p.WaitForExitAsync(timeout.Token);
            if (p.ExitCode != 0) throw new InvalidOperationException((await stderr).Trim());

            foreach (var line in stdout.Split('\n', StringSplitOptions.RemoveEmptyEntries))
            {
                var parts = line.TrimEnd('\r').Split('\t');
                if (parts[0] == "BASE")
                {
                    if (parts.Length > 1 && DateTime.TryParse(parts[1], out var when)) lastDeploy = when;
                }
                else if (parts.Length == 3)
                {
                    // Binary files report "-" for both counts.
                    int.TryParse(parts[0], out var added);
                    int.TryParse(parts[1], out var removed);
                    files.Add(new UnreleasedFile(parts[2], added, removed));
                }
            }
        }
        catch (Exception e)
        {
            _log.LogWarning(e, "Release notes: could not list unreleased changes.");
            filesError = "Could not work out what has changed: " + e.Message;
        }

        // 2. The draft, exactly as the deploy would ship it.
        List<UnreleasedNote>? draft = null;
        string? draftError = null;
        DateTime? draftModified = null;
        var draftPath = Path.Combine(repo, "release-notes", "draft.json");
        if (System.IO.File.Exists(draftPath))
        {
            try
            {
                draftModified = System.IO.File.GetLastWriteTime(draftPath);
                var file = System.Text.Json.JsonSerializer.Deserialize<DraftFile>(
                    await System.IO.File.ReadAllTextAsync(draftPath, ct),
                    new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true });
                draft = (file?.Notes ?? new())
                    .Where(n => !string.IsNullOrWhiteSpace(n.Title))
                    .Select(n =>
                    {
                        var kind = ReleaseDraftImporter.NormaliseKind(n.Kind);
                        return new UnreleasedNote(
                            kind, n.Title!.Trim(), Clean(n.Body, 1000), Clean(n.Area, 100),
                            ReleaseDraftImporter.ParseAudience(n.Audience, kind), Clean(n.Feature, 100));
                    })
                    .ToList();
            }
            catch (Exception e)
            {
                draftError = "release-notes\\draft.json could not be read: " + e.Message;
            }
        }

        return new UnreleasedDto(lastDeploy, files, filesError, draft, draftError, draftModified);
    }
}
