using System.Collections.Concurrent;
using Globeweigh.Api.Data;
using Globeweigh.Api.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace Globeweigh.Api.Auth;

// Who gets the weighbridge intercom's incoming-call card. Two layers, both set in Admin >
// Staff (Login):
//   - the ROLE's default (Role Config tab; dbo.GlobeweighRoleConfig, key "IntercomCalls").
//     Where a role has never been set, the built-in default applies: Sales do not get the
//     calls, every other role does.
//   - the PERSON's own setting (Custom Configurations; GlobeweighUser.IntercomCalls), which
//     overrides their role. null = not set, so their role decides.
public static class IntercomCallAccess
{
    public const string ConfigKey = "IntercomCalls";

    private const int RoleSales = 6; // eUserRole.Sales

    // The default for a role nobody has set.
    public static bool BuiltInFor(int roleId) => roleId != RoleSales;

    // What one role gives: what was set for it, else the built-in default.
    public static bool RoleGives(int roleId, IReadOnlyDictionary<int, bool> roleSettings) =>
        roleSettings.TryGetValue(roleId, out var set) ? set : BuiltInFor(roleId);

    // What a person gets when nothing has been set for them: what their role gives. (Someone
    // with no role has no office login, so never runs the app that shows the card.) A user
    // holds one role; should a legacy one hold several, any that withholds the calls wins.
    public static bool DefaultFor(IEnumerable<int> roleIds, IReadOnlyDictionary<int, bool> roleSettings) =>
        roleIds.Where(r => r > 0).All(r => RoleGives(r, roleSettings));

    public static bool Resolve(bool? setting, IEnumerable<int> roleIds, IReadOnlyDictionary<int, bool> roleSettings) =>
        setting ?? DefaultFor(roleIds, roleSettings);

    // The roles that have been set, by role id (fresh from the database: for the Staff screens).
    public static async Task<Dictionary<int, bool>> RoleSettingsAsync(GbEvergreenContext db, CancellationToken ct) =>
        await db.Set<RoleConfigEntity>().AsNoTracking()
            .Where(c => c.ConfigKey == ConfigKey)
            .ToDictionaryAsync(c => c.RoleId, c => c.Enabled, ct);

    // The overlay asks once a second from every running admin app, so the answer is kept for a
    // few seconds per user rather than read each time. Forget() drops one person's when Staff
    // changes them; ForgetAll() drops everyone's when a role's default changes.
    private static readonly TimeSpan CacheFor = TimeSpan.FromSeconds(15);
    private static readonly ConcurrentDictionary<int, (bool Sees, DateTime Until)> Cache = new();

    public static void Forget(int userId) => Cache.TryRemove(userId, out _);

    public static void ForgetAll() => Cache.Clear();

    // Whether this user gets the calls. Someone who cannot be found is left alone (true): this
    // only ever hides the card, it is not a permission.
    public static async Task<bool> SeesCallsAsync(GbEvergreenContext db, int userId, CancellationToken ct)
    {
        if (userId == 0) return true;
        if (Cache.TryGetValue(userId, out var hit) && hit.Until > DateTime.UtcNow) return hit.Sees;

        var user = await db.GlobeweighUsers.AsNoTracking()
            .Where(u => u.Id == userId)
            .Select(u => new { u.IntercomCalls, u.RoleId })
            .FirstOrDefaultAsync(ct);

        var sees = true;
        if (user != null)
        {
            if (user.IntercomCalls.HasValue)
            {
                sees = user.IntercomCalls.Value;
            }
            else
            {
                // Roles as the login reads them: the junction, with the single RoleId folded in.
                var roles = await db.Set<UserRoleEntity>().AsNoTracking()
                    .Where(r => r.UserId == userId)
                    .Select(r => r.RoleId)
                    .ToListAsync(ct);
                if (user.RoleId > 0) roles.Add(user.RoleId);
                sees = DefaultFor(roles, await RoleSettingsAsync(db, ct));
            }
        }

        Cache[userId] = (sees, DateTime.UtcNow + CacheFor);
        return sees;
    }
}
