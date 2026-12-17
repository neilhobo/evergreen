using Globeweigh.Api.Auth;
using Globeweigh.Api.Data;
using Globeweigh.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Globeweigh.Api.Controllers;

/// <summary>The weighbridge door intercoms: call state, the bell-press log and camera stills.</summary>
[Authorize]
[ApiController]
[Route("api/intercom")]
public class IntercomController : ControllerBase
{
    private readonly IntercomService _intercom;

    private readonly GbEvergreenContext _db;

    public IntercomController(IntercomService intercom, GbEvergreenContext db)
    {
        _intercom = intercom;
        _db = db;
    }

    /// <summary>Connection, ringing state, recent rings and the event log. Polled by the Intercom page.</summary>
    [HttpGet("status")]
    public ActionResult<IntercomStatusDto> GetStatus() => _intercom.GetStatus();

    /// <summary>The call in progress, if any. Polled by every admin app for the incoming-call overlay.</summary>
    /// <remarks>
    /// A user who is not to get the calls (Admin > Staff (Login) > Custom Configurations; Sales
    /// by default) is told there is no intercom at all, which is what an unconfigured API
    /// answers: their overlay never rings and drops back to its slow poll.
    /// </remarks>
    [HttpGet("call")]
    public async Task<ActionResult<IntercomCallDto>> GetCall(CancellationToken ct = default)
    {
        if (!await IntercomCallAccess.SeesCallsAsync(_db, this.GetUserId(), ct))
            return new IntercomCallDto { Enabled = false };
        return _intercom.GetCall();
    }

    /// <summary>Takes the call. First to answer wins; anyone after gets 409 naming who has it.</summary>
    [HttpPost("rings/{id:int}/answer")]
    public ActionResult<IntercomRingDto> Answer(int id)
    {
        var name = User.FindFirst("name")?.Value;
        var ring = _intercom.Answer(id, string.IsNullOrWhiteSpace(name) ? "someone" : name);
        if (ring != null) return ring;

        var now = _intercom.GetRing(id);
        var message = now?.AnsweredBy != null ? $"Answered by {now.AnsweredBy}" : "The call has ended";
        return Conflict(new { message });
    }

    [HttpPost("rings/{id:int}/hangup")]
    public IActionResult Hangup(int id)
    {
        _intercom.Hangup(id);
        return NoContent();
    }

    /// <summary>A live still from an intercom camera (?unit=name; the first unit when omitted).</summary>
    [HttpGet("snapshot")]
    public async Task<IActionResult> GetSnapshot([FromQuery] string? unit, CancellationToken ct)
    {
        var jpeg = await _intercom.TakeSnapshotAsync(unit, ct);
        return jpeg == null ? NotFound() : File(jpeg, "image/jpeg");
    }

    /// <summary>The still taken the moment the bell was pressed for this ring.</summary>
    [HttpGet("rings/{id:int}/snapshot")]
    public IActionResult GetRingSnapshot(int id)
    {
        var jpeg = _intercom.GetRingSnapshot(id);
        return jpeg == null ? NotFound() : File(jpeg, "image/jpeg");
    }
}
