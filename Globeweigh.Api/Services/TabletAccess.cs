using Globeweigh.Api.Data;
using Globeweigh.Api.Data.Entities;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.EntityFrameworkCore;

namespace Globeweigh.Api.Services;

// The picking tablets have no login token: on the site network their endpoints are simply
// anonymous. Some tablets now work off site on 4G, through the Cloudflare tunnel, and an
// anonymous endpoint there is open to the whole internet. So a request that comes in through
// the tunnel must carry either a signed-in user's token (the office web app off site) or a
// tablet's device key — a secret the tablet is handed when it registers on the site network
// (DeviceManagementController.Register) and then sends on every call as X-Device-Key.
// Site-network callers are untouched.
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class SiteOrTabletAttribute : Attribute, IAsyncActionFilter
{
    public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        var http = context.HttpContext;
        if (GateBarrierRelay.ViaTunnel(http.Request)
            && http.User.Identity?.IsAuthenticated != true
            && !context.ActionDescriptor.EndpointMetadata.OfType<OpenOffSiteAttribute>().Any()
            && !await TabletAccess.HasValidKeyAsync(http))
        {
            http.Response.Headers[TabletAccess.DeniedHeader] = "denied";
            context.Result = new UnauthorizedObjectResult(new { message = TabletAccess.NotSetUpMessage });
            return;
        }
        await next();
    }
}

// Marks one action of a [SiteOrTablet] controller as still open through the tunnel — for a
// URL a browser loads without being able to send a token (an <img src>).
[AttributeUsage(AttributeTargets.Method)]
public sealed class OpenOffSiteAttribute : Attribute { }

public static class TabletAccess
{
    public const string KeyHeader = "X-Device-Key";
    // Set on a refusal so the app can tell it from an ordinary 401 (a wrong passcode).
    public const string DeniedHeader = "X-Tablet-Access";
    public const string LocationHeader = "X-Location-Id";
    public const string NotSetUpMessage =
        "This tablet is not set up for remote use yet. Connect it to the site Wi-Fi once, then try again.";

    public static string? KeyFrom(HttpRequest request)
    {
        var key = request.Headers[KeyHeader].FirstOrDefault()?.Trim();
        return string.IsNullOrEmpty(key) ? null : key;
    }

    public static async Task<bool> HasValidKeyAsync(HttpContext http)
    {
        var key = KeyFrom(http.Request);
        if (key == null) return false;
        var db = http.RequestServices.GetRequiredService<GbEvergreenContext>();
        return await db.Set<Device>().AsNoTracking().AnyAsync(d => d.DeviceKey == key, http.RequestAborted);
    }

    // 32 random bytes, URL-safe.
    public static string NewKey() =>
        Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32))
            .TrimEnd('=').Replace('+', '-').Replace('/', '_');

    // The stock location the calling tablet says it is working at (X-Location-Id), or null
    // from a caller that does not send one (an app from before locations, the office).
    public static int? LocationFrom(HttpRequest request) =>
        int.TryParse(request.Headers[LocationHeader].FirstOrDefault(), out var id) && id > 0 ? id : null;
}
