import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:package_info_plus/package_info_plus.dart';

import '../api/api_client.dart';
import '../config.dart';
import '../models/pending_load.dart';
import '../models/update_info.dart';
import '../services/device_registration.dart';
import '../services/home_style.dart';
import '../services/patch_updater.dart';
import '../services/pick_location.dart';
import '../services/session.dart';
import '../services/vnc_companion.dart';
import '../theme/app_colors.dart';
import '../widgets/gradient_bg.dart';
import '../widgets/wordmark.dart';
import 'login_screen.dart';
import 'pending_loads_screen.dart';
import 'settings_screen.dart';
import 'update_screen.dart';

/// Landing screen — navy immersive entry with the Globeweigh wordmark and the
/// primary "Pending Loads" action. Also checks for a queued release and lets the
/// user install it in-app (the deployment "pull" flow).
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  final _api = ApiClient();

  UpdateInfo? _update;

  String? _deviceName;
  String? _ipAddress;
  String? _version;

  List<PendingLoad>? _pendingLoads;
  Timer? _pendingTimer;
  // "Later" on the update overlay hides it until this time (it re-appears — the
  // update must stay hard to miss, but can't hard-block work during a delivery).
  DateTime? _updateSnoozedUntil;

  // Over-the-air Dart patch (Shorebird) — see PatchUpdater. Its restart prompt can be put
  // off the same way as the APK prompt, and comes back the same way until the app restarts.
  final _patch = PatchUpdater.instance;
  DateTime? _restartSnoozedUntil;

  @override
  void initState() {
    super.initState();
    _checkForUpdate();
    _patch.state.addListener(_onPatchChanged);
    _patch.checkAndDownload();
    _loadDeviceInfo();
    _loadPendingCount();
    // Where the tablet is picking: redraw when it changes, and work it out now — after
    // asking (once) for the permission Android wants before it gives the Wi-Fi name. The
    // answer to that prompt lands a moment later, hence the second look.
    PickLocation.current.addListener(_onPatchChanged);
    HomeStylePref.current.addListener(_onPatchChanged);
    PickLocation.askForWifiNameOnce().then((_) => _syncNetwork());
    Future.delayed(const Duration(seconds: 10), _syncNetwork);
    // Remote support (droidVNC-NG): nudge its VNC server running — headless on a
    // provisioned device, a safe no-op everywhere else — and offer the one-time
    // install on devices that don't have it yet.
    VncCompanion.ensureRunning();
    _maybeOfferVncInstall();
    // Keep the home-screen count fresh AND keep re-checking for a queued release —
    // the tablets are left running for weeks, so a one-shot startup check meant a
    // pushed update was never seen until the next app restart.
    _pendingTimer = Timer.periodic(const Duration(minutes: 1), (_) async {
      await _syncNetwork();
      _loadPendingCount();
      _checkForUpdate();
      _patch.checkAndDownload();
    });
  }

  @override
  void dispose() {
    _pendingTimer?.cancel();
    _patch.state.removeListener(_onPatchChanged);
    PickLocation.current.removeListener(_onPatchChanged);
    HomeStylePref.current.removeListener(_onPatchChanged);
    super.dispose();
  }

  void _onPatchChanged() {
    if (mounted) setState(() {});
  }

  // One-time offer to install the droidVNC-NG remote-support companion (a separate
  // APK Android won't let us bundle-install silently). Declining never asks again;
  // a device can also be provisioned entirely via scripts/provision-vnc.ps1.
  Future<void> _maybeOfferVncInstall() async {
    if (!await VncCompanion.shouldOfferInstall()) return;
    await VncCompanion.markOffered();
    if (!mounted) return;
    final install = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Remote support'),
        content: const Text(
            'Install the remote-support module so the office can view this '
            "tablet's screen when helping you?"),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Not now')),
          FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Install')),
        ],
      ),
    );
    if (install != true) return;
    VncCompanion.installCompanion().listen((_) {}, onError: (Object e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Remote support install failed: $e')),
      );
    });
  }

  // Which connection to use (site server, or remote when off site) and whether the tablet
  // is on the main yard's Wi-Fi — which makes it the main yard. Runs every minute; never
  // prompts, and never changes the location for any other reason.
  Future<void> _syncNetwork() async {
    if (!mounted) return;
    final before = PickLocation.current.value?.id;
    await AppConfig.refresh();
    await PickLocation.refreshOptions(_api);
    await PickLocation.checkNetwork();
    if (!mounted) return;
    setState(() {});
    // Tell the server straight away when the location changed (it rides the check-in).
    if (PickLocation.current.value?.id != before) _checkForUpdate();
  }

  Future<void> _changeLocation() async {
    final chosen = await showDialog<LocationOption>(
      context: context,
      builder: (_) => _LocationDialog(api: _api),
    );
    if (chosen == null) return;
    await PickLocation.choose(chosen, Session.current?.fullName);
    _checkForUpdate();
    // On the main yard's Wi-Fi the network has the last word.
    await _syncNetwork();
  }

  Future<void> _loadPendingCount() async {
    try {
      final rows = await _api.getPending();
      if (!mounted) return;
      setState(() => _pendingLoads = rows);
    } catch (_) {
      // Leave the last known count (or unknown) if the server can't be reached.
    }
  }

  Future<void> _loadDeviceInfo() async {
    final name = await DeviceRegistration.deviceName();
    String? version;
    try {
      version = (await PackageInfo.fromPlatform()).version;
    } catch (_) {}
    final ip = await _localIpAddress();
    if (!mounted) return;
    setState(() {
      _deviceName = name;
      _version = version;
      _ipAddress = ip;
    });
  }

  /// The device's own LAN IPv4 (e.g. the WiFi address). Prefers a private-range
  /// address; best-effort, returns null if it can't be determined.
  static Future<String?> _localIpAddress() async {
    try {
      final ifaces = await NetworkInterface.list(
        type: InternetAddressType.IPv4,
        includeLoopback: false,
      );
      final addrs = [
        for (final i in ifaces) ...i.addresses.map((a) => a.address),
      ];
      if (addrs.isEmpty) return null;
      return addrs.firstWhere(
        (a) => a.startsWith('192.168.') || a.startsWith('10.') || a.startsWith('172.'),
        orElse: () => addrs.first,
      );
    } catch (_) {
      return null;
    }
  }

  Future<void> _checkForUpdate() async {
    final info = await DeviceRegistration.checkForUpdate();
    if (!mounted) return;
    setState(() => _update = (info?.pendingUpdate ?? false) ? info : null);
  }

  // The full-screen update prompt shows whenever a release is queued, except during
  // a "Later" snooze (which expires, so it keeps coming back until installed).
  bool get _showUpdateOverlay =>
      _update != null &&
      (_updateSnoozedUntil == null ||
          DateTime.now().isAfter(_updateSnoozedUntil!));

  // A downloaded patch wants a restart. A queued APK release outranks it (a full release
  // carries the patch's code and more), so the two prompts never stack.
  bool get _showRestartOverlay =>
      _update == null &&
      _patch.state.value == PatchState.restartRequired &&
      (_restartSnoozedUntil == null ||
          DateTime.now().isAfter(_restartSnoozedUntil!));

  // [loadId]: go straight to that load (the "Location rail" style's load rows).
  Future<void> _openPendingLoads(BuildContext context, {int? loadId}) async {
    await Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => PendingLoadsScreen(initialLoadId: loadId),
      ),
    );
    _loadPendingCount();
  }

  // Android's Wi-Fi + mobile-data switches, slid up over the app, so the picker can turn
  // the SIM on or off without leaving it (an app may not flip mobile data itself). The
  // connection is re-checked a few times afterwards so the home screen catches up quickly.
  Future<void> _openInternetPanel() async {
    var opened = false;
    try {
      opened = await const MethodChannel('globeweigh/app')
              .invokeMethod<bool>('openInternetPanel') ??
          false;
    } catch (_) {}
    if (!mounted) return;
    if (!opened) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Could not open the connection settings on this tablet.'),
        ),
      );
      return;
    }
    for (final s in const [4, 10, 20]) {
      Future.delayed(Duration(seconds: s), _syncNetwork);
    }
  }

  // The Update screen: with a queued [release] it offers that; without, it checks for one
  // (and for a patch) itself — the discreet button beside Settings.
  Future<void> _openUpdate({UpdateInfo? release}) async {
    await Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => UpdateScreen(release: release)),
    );
    if (!mounted) return;
    // Put off from the Update screen: do not throw the prompt straight back up.
    setState(() => _updateSnoozedUntil =
        DateTime.now().add(const Duration(minutes: 10)));
    _checkForUpdate();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.navy,
      body: Stack(
        children: [
          _homeBody(context),
          // Front-and-center update prompt — scrim over the whole home screen so a
          // queued release can't be missed.
          if (_showUpdateOverlay)
            Positioned.fill(
              child: ColoredBox(
                color: Colors.black.withValues(alpha: 0.65),
                child: Center(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.all(24),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 520),
                      child: _UpdateOverlay(
                        version: _update?.pendingVersion,
                        onUpdate: () => _openUpdate(release: _update),
                        onLater: () => setState(() => _updateSnoozedUntil =
                            DateTime.now().add(const Duration(minutes: 10))),
                      ),
                    ),
                  ),
                ),
              ),
            )
          // Same treatment once a patch is on the device: front and centre, over a scrim,
          // with the one button that matters.
          else if (_showRestartOverlay)
            Positioned.fill(
              child: ColoredBox(
                color: Colors.black.withValues(alpha: 0.65),
                child: Center(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.all(24),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 520),
                      child: _RestartOverlay(
                        patchNumber: _patch.nextPatch,
                        onRestart: PatchUpdater.restartApp,
                        onLater: () => setState(() => _restartSnoozedUntil =
                            DateTime.now().add(const Duration(minutes: 10))),
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _homeBody(BuildContext context) {
    return GradientBg(
        child: SafeArea(
          child: Column(
            children: [
              // Top bar: dev-only DB switch on the left, the signed-in user +
              // Sign out prominent on the right.
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                child: Row(
                  children: [
                    // Dev-only: flip the running debug build between the local and
                    // PROD API/DB. Hidden entirely in release builds.
                    // The wordmark sits small in the corner, leaving the middle of the
                    // screen to the location and the way into picking.
                    const Wordmark(iconSize: 30, fontSize: 18),
                    if (kDebugMode) ...[
                      const SizedBox(width: 14),
                      _DbSwitch(onChanged: _loadPendingCount),
                    ],
                    const Spacer(),
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 16, vertical: 8),
                      decoration: BoxDecoration(
                        color: Colors.white.withValues(alpha: 0.08),
                        borderRadius: BorderRadius.circular(24),
                        border: Border.all(
                            color: Colors.white.withValues(alpha: 0.18)),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Container(
                            width: 28,
                            height: 28,
                            decoration: BoxDecoration(
                              color: AppColors.accent.withValues(alpha: 0.18),
                              shape: BoxShape.circle,
                            ),
                            child: const Icon(Icons.person,
                                color: AppColors.accent, size: 17),
                          ),
                          const SizedBox(width: 10),
                          Text(
                            Session.current?.fullName ?? '—',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontFamily: 'Poppins',
                              fontSize: 15,
                              fontWeight: FontWeight.w600,
                              color: Colors.white,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 10),
                    OutlinedButton.icon(
                      icon: const Icon(Icons.logout, size: 18),
                      label: const Text('Sign out'),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: Colors.white,
                        side: BorderSide(
                            color: Colors.white.withValues(alpha: 0.35)),
                        padding: const EdgeInsets.symmetric(
                            horizontal: 16, vertical: 10),
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(24)),
                        textStyle: const TextStyle(
                          fontFamily: 'Poppins',
                          fontSize: 14,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      onPressed: _signOut,
                    ),
                  ],
                ),
              ),
              Expanded(
                child: Center(
                  child: SingleChildScrollView(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 28, vertical: 24),
                    child: ConstrainedBox(
                      // The side-by-side styles (Settings > Home screen) want more room.
                      constraints: BoxConstraints(
                        maxWidth: switch (HomeStylePref.current.value) {
                          HomeStyle.original => 560,
                          HomeStyle.twin => 900,
                          HomeStyle.rail => 980,
                        },
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                    if (_update != null) ...[
                      _UpdateBanner(
                        version: _update!.pendingVersion,
                        onUpdate: () => _openUpdate(release: _update),
                      ),
                    ] else if (_patch.state.value.showsBanner) ...[
                      // A patch on its way (or waiting on a restart the picker put off).
                      _PatchBanner(
                        state: _patch.state.value,
                        error: _patch.error,
                        onRetry: _patch.checkAndDownload,
                        onRestart: PatchUpdater.restartApp,
                      ),
                    ],
                    if (_update != null || _patch.state.value.showsBanner)
                      const SizedBox(height: 24),
                    // No picking until the tablet has a location: every style gets a
                    // null "open" then, and greys itself out.
                    if (HomeStylePref.current.value == HomeStyle.twin)
                      _TwinTiles(
                        location: PickLocation.current.value,
                        onMainYardNetwork: PickLocation.onMainYardNetwork,
                        mainYardSsid: PickLocation.mainYardSsid,
                        onChange: _changeLocation,
                        loads: _pendingLoads,
                        onOpen: PickLocation.current.value == null
                            ? null
                            : () => _openPendingLoads(context),
                      )
                    else if (HomeStylePref.current.value == HomeStyle.rail)
                      _RailBoard(
                        location: PickLocation.current.value,
                        onMainYardNetwork: PickLocation.onMainYardNetwork,
                        mainYardSsid: PickLocation.mainYardSsid,
                        onChange: _changeLocation,
                        loads: _pendingLoads,
                        onOpen: PickLocation.current.value == null
                            ? null
                            : (id) => _openPendingLoads(context, loadId: id),
                      )
                    else ...[
                      _LocationCard(
                        location: PickLocation.current.value,
                        onMainYardNetwork: PickLocation.onMainYardNetwork,
                        mainYardSsid: PickLocation.mainYardSsid,
                        onChange: _changeLocation,
                      ),
                      const SizedBox(height: 18),
                      _PendingButton(
                        count: _pendingLoads?.length,
                        onTap: PickLocation.current.value == null
                            ? null
                            : () => _openPendingLoads(context),
                      ),
                    ],
                    if (PickLocation.current.value == null) ...[
                      const SizedBox(height: 12),
                      Text(
                        'Choose a location before picking. Loads stay locked until you do.',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontFamily: 'Poppins',
                          fontSize: 14,
                          color: Colors.white.withValues(alpha: 0.82),
                        ),
                      ),
                    ],
                        ],
                      ),
                    ),
                  ),
                ),
              ),
              // Device details bottom-left; bottom-right, a quiet "check for update" and
              // then Settings (scanner setup).
              Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Expanded(
                    child: _DeviceInfoPanel(
                      name: _deviceName,
                      ipAddress: _ipAddress,
                      remote: AppConfig.isRemote,
                      version: _version,
                      patch: _patch.currentPatch,
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(0, 0, 10, 22),
                    child: OutlinedButton.icon(
                      icon: const Icon(Icons.sim_card_outlined, size: 20),
                      label: const Text('Wi-Fi / SIM'),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: Colors.white,
                        minimumSize: const Size(0, 52),
                        padding: const EdgeInsets.symmetric(horizontal: 18),
                        side: BorderSide(
                          color: Colors.white.withValues(alpha: 0.35),
                        ),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(26),
                        ),
                        textStyle: const TextStyle(
                          fontFamily: 'Poppins',
                          fontSize: 15,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      onPressed: _openInternetPanel,
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(0, 0, 6, 23),
                    child: IconButton(
                      tooltip: 'Check for update',
                      iconSize: 22,
                      padding: const EdgeInsets.all(14),
                      icon: const Icon(Icons.system_update_alt),
                      style: IconButton.styleFrom(
                        foregroundColor: Colors.white.withValues(alpha: 0.45),
                      ),
                      onPressed: () => _openUpdate(),
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(0, 0, 20, 20),
                    child: IconButton(
                      tooltip: 'Settings',
                      iconSize: 28,
                      padding: const EdgeInsets.all(14),
                      icon: const Icon(Icons.settings),
                      style: IconButton.styleFrom(
                        foregroundColor: Colors.white,
                        backgroundColor: Colors.white.withValues(alpha: 0.08),
                        side: BorderSide(
                          color: Colors.white.withValues(alpha: 0.18),
                        ),
                      ),
                      onPressed: () => Navigator.of(context).push(
                        MaterialPageRoute(
                          builder: (_) => const SettingsScreen(),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
    );
  }

  void _signOut() {
    Session.signOut();
    Navigator.of(context).pushReplacement(
      MaterialPageRoute(builder: (_) => const LoginScreen()),
    );
  }
}

/// Green "update available" card under the top bar: the way into the Update screen, where
/// the release downloads, installs and restarts the app.
class _UpdateBanner extends StatelessWidget {
  final String? version;
  final VoidCallback onUpdate;

  const _UpdateBanner({required this.version, required this.onUpdate});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppColors.accent.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppColors.accent.withValues(alpha: 0.5)),
      ),
      child: Row(
        children: [
          const Icon(Icons.system_update, color: AppColors.accent),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              version != null ? 'Update available — v$version' : 'Update available',
              style: const TextStyle(
                fontFamily: 'Poppins',
                fontSize: 15,
                fontWeight: FontWeight.w600,
                color: Colors.white,
              ),
            ),
          ),
          const SizedBox(width: 12),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: AppColors.accent,
              foregroundColor: AppColors.navyDeep,
              minimumSize: const Size(140, 48),
            ),
            onPressed: onUpdate,
            child: const Text('Update'),
          ),
        ],
      ),
    );
  }
}

/// Full-screen, front-and-center update prompt shown over a scrim whenever a
/// release is queued for this device. Big icon + version + a large Update Now
/// button that opens the Update screen; "Later" snoozes it for 10 minutes (it
/// re-appears until installed).
class _UpdateOverlay extends StatelessWidget {
  final String? version;
  final VoidCallback onUpdate;
  final VoidCallback onLater;

  const _UpdateOverlay({
    required this.version,
    required this.onUpdate,
    required this.onLater,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(32, 36, 32, 24),
      decoration: BoxDecoration(
        color: AppColors.navy,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppColors.accent.withValues(alpha: 0.6)),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.5),
            blurRadius: 30,
            offset: const Offset(0, 10),
          ),
        ],
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Center(
            child: Container(
              width: 84,
              height: 84,
              decoration: BoxDecoration(
                color: AppColors.accent.withValues(alpha: 0.15),
                shape: BoxShape.circle,
              ),
              child:
                  const Icon(Icons.system_update, color: AppColors.accent, size: 44),
            ),
          ),
          const SizedBox(height: 20),
          const Text(
            'Update available',
            textAlign: TextAlign.center,
            style: TextStyle(
              fontFamily: 'Poppins',
              fontSize: 24,
              fontWeight: FontWeight.w700,
              color: Colors.white,
            ),
          ),
          if (version != null) ...[
            const SizedBox(height: 4),
            Text(
              'Version $version is ready to install',
              textAlign: TextAlign.center,
              style: TextStyle(
                fontFamily: 'Poppins',
                fontSize: 15,
                fontWeight: FontWeight.w500,
                color: Colors.white.withValues(alpha: 0.7),
              ),
            ),
          ],
          const SizedBox(height: 24),
          ElevatedButton.icon(
            icon: const Icon(Icons.download, size: 24),
            label: const Text('Update Now'),
            style: ElevatedButton.styleFrom(
              backgroundColor: AppColors.accent,
              foregroundColor: Colors.white,
              minimumSize: const Size.fromHeight(60),
              textStyle: const TextStyle(
                fontFamily: 'Poppins',
                fontSize: 18,
                fontWeight: FontWeight.w700,
              ),
            ),
            onPressed: onUpdate,
          ),
          const SizedBox(height: 8),
          TextButton(
            onPressed: onLater,
            style: TextButton.styleFrom(
              foregroundColor: Colors.white.withValues(alpha: 0.6),
              textStyle: const TextStyle(
                fontFamily: 'Poppins',
                fontSize: 14,
                fontWeight: FontWeight.w500,
              ),
            ),
            child: const Text('Later'),
          ),
        ],
      ),
    );
  }
}

/// Card under the wordmark while an over-the-air patch is on its way, has landed and
/// waits on a restart the picker put off, or failed to fetch — the APK banner's green,
/// so an update looks like an update whichever way it arrives.
class _PatchBanner extends StatelessWidget {
  final PatchState state;
  final String? error;
  final VoidCallback onRetry;
  final VoidCallback onRestart;

  const _PatchBanner({
    required this.state,
    required this.error,
    required this.onRetry,
    required this.onRestart,
  });

  @override
  Widget build(BuildContext context) {
    final (title, detail) = switch (state) {
      PatchState.downloading => (
          'Updating…',
          'Downloading the latest version — you can carry on working',
        ),
      PatchState.restartRequired => (
          'Update installed',
          'Restart the app to use the new version',
        ),
      _ => ('Update failed', error ?? 'Will try again shortly'),
    };
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppColors.accent.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppColors.accent.withValues(alpha: 0.5)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (state == PatchState.downloading)
                const Padding(
                  padding: EdgeInsets.all(2),
                  child: SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(
                      strokeWidth: 2.5,
                      valueColor: AlwaysStoppedAnimation(AppColors.accent),
                    ),
                  ),
                )
              else
                Icon(
                  state == PatchState.restartRequired
                      ? Icons.restart_alt
                      : Icons.error_outline,
                  color: AppColors.accent,
                ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: const TextStyle(
                        fontFamily: 'Poppins',
                        fontSize: 15,
                        fontWeight: FontWeight.w600,
                        color: Colors.white,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      detail,
                      style: TextStyle(
                        fontFamily: 'Poppins',
                        fontSize: 13,
                        color: Colors.white.withValues(alpha: 0.7),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          if (state == PatchState.restartRequired) ...[
            const SizedBox(height: 12),
            ElevatedButton.icon(
              icon: const Icon(Icons.restart_alt, size: 20),
              label: const Text('Restart app'),
              style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.accent,
                minimumSize: const Size.fromHeight(48),
              ),
              onPressed: onRestart,
            ),
          ] else if (state == PatchState.failed) ...[
            const SizedBox(height: 12),
            ElevatedButton.icon(
              icon: const Icon(Icons.refresh, size: 20),
              label: const Text('Retry'),
              style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.accent,
                minimumSize: const Size.fromHeight(48),
              ),
              onPressed: onRetry,
            ),
          ],
        ],
      ),
    );
  }
}

/// Front-and-centre prompt once a patch is on the device: the new version only runs from
/// the next launch, so the one thing to do is restart — the big button does it. "Later"
/// puts it off for 10 minutes (the banner under the wordmark keeps the button to hand).
class _RestartOverlay extends StatelessWidget {
  final int? patchNumber;
  final VoidCallback onRestart;
  final VoidCallback onLater;

  const _RestartOverlay({
    required this.patchNumber,
    required this.onRestart,
    required this.onLater,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(32, 36, 32, 24),
      decoration: BoxDecoration(
        color: AppColors.navy,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppColors.accent.withValues(alpha: 0.6)),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.5),
            blurRadius: 30,
            offset: const Offset(0, 10),
          ),
        ],
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Center(
            child: Container(
              width: 84,
              height: 84,
              decoration: BoxDecoration(
                color: AppColors.accent.withValues(alpha: 0.15),
                shape: BoxShape.circle,
              ),
              child: const Icon(Icons.check_circle_outline,
                  color: AppColors.accent, size: 44),
            ),
          ),
          const SizedBox(height: 20),
          const Text(
            'Update installed',
            textAlign: TextAlign.center,
            style: TextStyle(
              fontFamily: 'Poppins',
              fontSize: 24,
              fontWeight: FontWeight.w700,
              color: Colors.white,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            patchNumber != null
                ? 'Patch $patchNumber is ready. Restart the app to use the new version.'
                : 'Restart the app to use the new version.',
            textAlign: TextAlign.center,
            style: TextStyle(
              fontFamily: 'Poppins',
              fontSize: 15,
              fontWeight: FontWeight.w500,
              color: Colors.white.withValues(alpha: 0.7),
            ),
          ),
          const SizedBox(height: 24),
          ElevatedButton.icon(
            icon: const Icon(Icons.restart_alt, size: 24),
            label: const Text('Restart app'),
            style: ElevatedButton.styleFrom(
              backgroundColor: AppColors.accent,
              foregroundColor: Colors.white,
              minimumSize: const Size.fromHeight(60),
              textStyle: const TextStyle(
                fontFamily: 'Poppins',
                fontSize: 18,
                fontWeight: FontWeight.w700,
              ),
            ),
            onPressed: onRestart,
          ),
          const SizedBox(height: 8),
          TextButton(
            onPressed: onLater,
            style: TextButton.styleFrom(
              foregroundColor: Colors.white.withValues(alpha: 0.6),
              textStyle: const TextStyle(
                fontFamily: 'Poppins',
                fontSize: 14,
                fontWeight: FontWeight.w500,
              ),
            ),
            child: const Text('Later'),
          ),
        ],
      ),
    );
  }
}

/// Bottom-left device identity panel — device name, LAN IP and app version (with the
/// patch it is on, when it is on one). Shown muted so it sits quietly beneath the
/// primary actions.
class _DeviceInfoPanel extends StatelessWidget {
  final String? name;
  final String? ipAddress;
  // Off site: talking to the server through the remote connection, not the site network.
  final bool remote;
  final String? version;
  final int? patch;

  const _DeviceInfoPanel({
    this.name,
    this.ipAddress,
    this.remote = false,
    this.version,
    this.patch,
  });

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: Alignment.centerLeft,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(24, 4, 24, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _row(Icons.smartphone, name ?? '…'),
            remote
                ? _row(Icons.signal_cellular_alt, 'Remote connection')
                : _row(Icons.wifi, 'Site network · ${ipAddress ?? '…'}'),
            _row(
              Icons.info_outline,
              version == null
                  ? '…'
                  : patch == null
                      ? 'v$version'
                      : 'v$version · patch $patch',
            ),
          ],
        ),
      ),
    );
  }

  Widget _row(IconData icon, String text) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 1.5),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 14, color: Colors.white.withValues(alpha: 0.40)),
          const SizedBox(width: 7),
          Text(
            text,
            style: TextStyle(
              fontFamily: 'Poppins',
              fontSize: 12,
              fontWeight: FontWeight.w400,
              letterSpacing: 0.2,
              color: Colors.white.withValues(alpha: 0.55),
            ),
          ),
        ],
      ),
    );
  }
}

/// Dev-only pill (bottom-right of the home screen) that flips the running debug build
/// between the local and PROD API/DB — the mobile equivalent of the TauriAdmin DB
/// switcher. Tapping opens a chooser; picking a target persists the override, re-resolves
/// the API base URL and refreshes the home counts. Never built in release.
class _DbSwitch extends StatefulWidget {
  final VoidCallback onChanged;

  const _DbSwitch({required this.onChanged});

  @override
  State<_DbSwitch> createState() => _DbSwitchState();
}

class _DbSwitchState extends State<_DbSwitch> {
  DbTarget _current = AppConfig.currentTarget;

  bool get _isProd => _current == DbTarget.prod;

  // Match the TauriAdmin DB switcher: PROD green, Local amber/yellow.
  static const Color _prodColor = Color(0xFF4CAF50);
  static const Color _localColor = Color(0xFFF5B301);
  static Color _colorFor(DbTarget t) =>
      t == DbTarget.prod ? _prodColor : _localColor;

  Future<void> _pick() async {
    final chosen = await showModalBottomSheet<DbTarget>(
      context: context,
      backgroundColor: AppColors.navy,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Padding(
              padding: EdgeInsets.fromLTRB(20, 16, 20, 8),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Text(
                  'Switch database',
                  style: TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                    color: Colors.white,
                  ),
                ),
              ),
            ),
            for (final target in DbTarget.values)
              ListTile(
                leading: Icon(
                  target == DbTarget.prod
                      ? Icons.cloud_outlined
                      : Icons.computer_outlined,
                  color: _colorFor(target),
                ),
                title: Text(
                  target == DbTarget.prod ? 'PROD' : 'Local',
                  style: const TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                    color: Colors.white,
                  ),
                ),
                trailing: target == _current
                    ? const Icon(Icons.check, color: Colors.white70, size: 20)
                    : null,
                onTap: () => Navigator.of(context).pop(target),
              ),
          ],
        ),
      ),
    );
    if (chosen == null || chosen == _current) return;
    await AppConfig.setDbTargetOverride(chosen);
    await AppConfig.resolve();
    if (!mounted) return;
    setState(() => _current = AppConfig.currentTarget);
    widget.onChanged();
  }

  @override
  Widget build(BuildContext context) {
    final color = _colorFor(_current);
    return InkWell(
      onTap: _pick,
      borderRadius: BorderRadius.circular(20),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.12),
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: color.withValues(alpha: 0.55)),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 8,
              height: 8,
              decoration: BoxDecoration(color: color, shape: BoxShape.circle),
            ),
            const SizedBox(width: 7),
            Text(
              'DB: ${_isProd ? 'PROD' : 'Local'}',
              style: const TextStyle(
                fontFamily: 'Poppins',
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: Colors.white,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// The tablet's picking location, front and centre above Pending Loads: the yard's name in
/// big letters, how it was decided, and the way to change it. Green for the main yard, amber
/// for any other, grey and dashed while none is set (picking is locked until one is).
class _LocationCard extends StatelessWidget {
  final PickLocationState? location;
  final bool onMainYardNetwork;
  final String mainYardSsid;
  final VoidCallback onChange;

  const _LocationCard({
    required this.location,
    required this.onMainYardNetwork,
    required this.mainYardSsid,
    required this.onChange,
  });

  static const Color _amber = Color(0xFFFBBF24);
  static const Color _unset = Color(0xFFB8C2D1);

  static String _when(DateTime t) {
    final hm =
        '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
    final now = DateTime.now();
    final today = t.year == now.year && t.month == now.month && t.day == now.day;
    return today ? 'at $hm' : 'on ${t.day}/${t.month} at $hm';
  }

  // The site Wi-Fi decides while the tablet is on it, so there is nothing to change.
  static bool isLocked(PickLocationState? loc, bool onMainYardNetwork) =>
      loc != null && loc.auto && onMainYardNetwork;

  static Color colorFor(PickLocationState? loc) => loc == null
      ? _unset
      : loc.auto
      ? AppColors.success
      : _amber;

  static String subFor(
    PickLocationState? loc,
    bool onMainYardNetwork,
    String mainYardSsid,
  ) => loc == null
      ? 'Choose where this tablet is working'
      : isLocked(loc, onMainYardNetwork)
      ? 'Set automatically · on $mainYardSsid Wi-Fi'
      : loc.auto
      ? 'Set automatically ${_when(loc.setAt)} · stays until changed'
      : '${loc.setBy == null ? 'Chosen' : 'Chosen by ${loc.setBy}'} '
            '${_when(loc.setAt)} · stays until changed';

  @override
  Widget build(BuildContext context) {
    final loc = location;
    final locked = isLocked(loc, onMainYardNetwork);
    final color = colorFor(loc);
    final sub = subFor(loc, onMainYardNetwork, mainYardSsid);
    return Container(
      padding: const EdgeInsets.fromLTRB(20, 18, 18, 18),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.06),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: color, width: 2),
      ),
      child: Row(
        children: [
          Container(
            width: 56,
            height: 56,
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.08),
              shape: BoxShape.circle,
            ),
            child: Icon(Icons.place_outlined, color: color, size: 30),
          ),
          const SizedBox(width: 16),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'PICKING LOCATION',
                  style: TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    letterSpacing: 2,
                    color: Colors.white.withValues(alpha: 0.7),
                  ),
                ),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(
                    loc == null ? 'NOT SET' : loc.name.toUpperCase(),
                    maxLines: 1,
                    style: TextStyle(
                      fontFamily: 'Poppins',
                      fontSize: 34,
                      fontWeight: FontWeight.w700,
                      height: 1.2,
                      color: color,
                    ),
                  ),
                ),
                Text(
                  sub,
                  style: TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 13,
                    fontWeight: FontWeight.w500,
                    color: Colors.white.withValues(alpha: 0.82),
                  ),
                ),
              ],
            ),
          ),
          if (!locked) ...[
            const SizedBox(width: 12),
            OutlinedButton(
              onPressed: onChange,
              style: OutlinedButton.styleFrom(
                foregroundColor: Colors.white,
                minimumSize: const Size(0, 52),
                padding: const EdgeInsets.symmetric(horizontal: 20),
                side: BorderSide(color: Colors.white.withValues(alpha: 0.6)),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
                textStyle: const TextStyle(
                  fontFamily: 'Poppins',
                  fontSize: 16,
                  fontWeight: FontWeight.w600,
                ),
              ),
              child: Text(loc == null ? 'Choose' : 'Change'),
            ),
          ],
        ],
      ),
    );
  }
}

/// "Where is this tablet working?" — one big tile per stock location. Returns the one
/// tapped, or null on Cancel. With no list to show (the server has never been reached) it
/// offers a retry instead.
class _LocationDialog extends StatefulWidget {
  final ApiClient api;
  const _LocationDialog({required this.api});

  @override
  State<_LocationDialog> createState() => _LocationDialogState();
}

class _LocationDialogState extends State<_LocationDialog> {
  bool _loading = false;

  @override
  void initState() {
    super.initState();
    // The cached list shows at once; this picks up a location added since.
    _refresh();
  }

  Future<void> _refresh() async {
    setState(() => _loading = true);
    await PickLocation.refreshOptions(widget.api);
    if (mounted) setState(() => _loading = false);
  }

  @override
  Widget build(BuildContext context) {
    final options = PickLocation.options;
    final currentId = PickLocation.current.value?.id;
    return Dialog(
      backgroundColor: AppColors.navy,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(20),
        side: BorderSide(color: Colors.white.withValues(alpha: 0.25)),
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 760),
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'Where is this tablet working?',
                style: TextStyle(
                  fontFamily: 'Poppins',
                  fontSize: 24,
                  fontWeight: FontWeight.w700,
                  color: Colors.white,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                'It stays on the location you choose until you change it here, or the '
                'tablet joins ${PickLocation.mainYardSsid} Wi-Fi.',
                style: TextStyle(
                  fontFamily: 'Poppins',
                  fontSize: 14,
                  color: Colors.white.withValues(alpha: 0.82),
                ),
              ),
              const SizedBox(height: 20),
              if (options.isEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 20),
                  child: Text(
                    _loading
                        ? 'Loading locations…'
                        : 'Could not load the locations. Check the connection and try again.',
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      fontFamily: 'Poppins',
                      fontSize: 15,
                      color: Colors.white,
                    ),
                  ),
                )
              else
                Flexible(
                  child: SingleChildScrollView(
                    child: LayoutBuilder(
                      builder: (context, box) {
                        const gap = 14.0;
                        final w = (box.maxWidth - gap) / 2;
                        return Wrap(
                          spacing: gap,
                          runSpacing: gap,
                          children: [
                            for (final o in options)
                              SizedBox(
                                width: w,
                                child: _tile(o, o.id == currentId),
                              ),
                          ],
                        );
                      },
                    ),
                  ),
                ),
              const SizedBox(height: 20),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  if (options.isEmpty && !_loading)
                    Padding(
                      padding: const EdgeInsets.only(right: 12),
                      child: FilledButton(
                        onPressed: _refresh,
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(0, 52),
                        ),
                        child: const Text('Try again'),
                      ),
                    ),
                  OutlinedButton(
                    onPressed: () => Navigator.of(context).pop(),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: Colors.white,
                      minimumSize: const Size(0, 52),
                      padding: const EdgeInsets.symmetric(horizontal: 26),
                      side: BorderSide(
                        color: Colors.white.withValues(alpha: 0.6),
                      ),
                    ),
                    child: const Text('Cancel'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _tile(LocationOption o, bool isCurrent) {
    return Material(
      color: Colors.white.withValues(alpha: 0.08),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: BorderSide(
          color: isCurrent
              ? _LocationCard._amber
              : Colors.white.withValues(alpha: 0.28),
          width: isCurrent ? 2 : 1,
        ),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => Navigator.of(context).pop(o),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 22),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Flexible(
                    child: Text(
                      o.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontFamily: 'Poppins',
                        fontSize: 22,
                        fontWeight: FontWeight.w700,
                        color: Colors.white,
                      ),
                    ),
                  ),
                  if (isCurrent) ...[
                    const SizedBox(width: 10),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 9,
                        vertical: 2,
                      ),
                      decoration: BoxDecoration(
                        color: _LocationCard._amber,
                        borderRadius: BorderRadius.circular(20),
                      ),
                      child: const Text(
                        'CURRENT',
                        style: TextStyle(
                          fontFamily: 'Poppins',
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                          color: AppColors.navy,
                        ),
                      ),
                    ),
                  ],
                ],
              ),
              const SizedBox(height: 2),
              Text(
                o.isMainYard
                    ? 'Set automatically on ${PickLocation.mainYardSsid} Wi-Fi'
                    : 'Off site',
                style: TextStyle(
                  fontFamily: 'Poppins',
                  fontSize: 13,
                  color: Colors.white.withValues(alpha: 0.82),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Shared pieces of the load preview (a row per load: trailer, haulier, pallets picked),
/// used by the Twin tiles style.
class _PendingPanel {
  _PendingPanel._();

  static TextStyle _line(Color c) => TextStyle(
    fontFamily: 'Poppins',
    fontSize: 13,
    fontWeight: FontWeight.w500,
    color: c,
  );

  static Widget preview(PendingLoad l, Color fg, Color soft) {
    final trailer = (l.trailerNo ?? '').trim();
    final haulier = (l.haulierName ?? '').trim();
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2.5),
      child: Row(
        children: [
          SizedBox(
            width: 58,
            child: Text(
              trailer.isEmpty ? '—' : trailer,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontFamily: 'Poppins',
                fontSize: 14,
                fontWeight: FontWeight.w700,
                color: fg,
              ),
            ),
          ),
          Expanded(
            child: Text(
              haulier.isEmpty ? 'No haulier' : haulier,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: _line(soft),
            ),
          ),
          const SizedBox(width: 8),
          Text(
            '${l.pickedPallets}/${l.totalPallets}',
            style: TextStyle(
              fontFamily: 'Poppins',
              fontSize: 14,
              fontWeight: FontWeight.w700,
              color: fg,
            ),
          ),
        ],
      ),
    );
  }
}

/// Style "Twin tiles": the location and Pending Loads as two equal tiles side by side —
/// the location outlined, Pending Loads filled with a preview of the loads and a white
/// "Start picking" bar.
class _TwinTiles extends StatelessWidget {
  final PickLocationState? location;
  final bool onMainYardNetwork;
  final String mainYardSsid;
  final VoidCallback onChange;
  final List<PendingLoad>? loads;
  final VoidCallback? onOpen;

  const _TwinTiles({
    required this.location,
    required this.onMainYardNetwork,
    required this.mainYardSsid,
    required this.onChange,
    required this.loads,
    required this.onOpen,
  });

  @override
  Widget build(BuildContext context) {
    final loc = location;
    final locked = _LocationCard.isLocked(loc, onMainYardNetwork);
    final color = _LocationCard.colorFor(loc);
    final enabled = onOpen != null;
    final fg = enabled ? Colors.white : Colors.white.withValues(alpha: 0.55);
    final soft = Colors.white.withValues(alpha: enabled ? 0.88 : 0.45);
    final rows = loads;
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(
            child: Container(
              padding: const EdgeInsets.all(22),
              decoration: BoxDecoration(
                color: Colors.white.withValues(alpha: 0.06),
                borderRadius: BorderRadius.circular(22),
                border: Border.all(color: color, width: 2),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Align(
                    alignment: Alignment.centerLeft,
                    child: _roundIcon(Icons.place_outlined, color),
                  ),
                  const SizedBox(height: 14),
                  _caps('PICKING LOCATION', Colors.white.withValues(alpha: 0.7)),
                  FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: Alignment.centerLeft,
                    child: Text(
                      loc == null ? 'NOT SET' : loc.name.toUpperCase(),
                      maxLines: 1,
                      style: TextStyle(
                        fontFamily: 'Poppins',
                        fontSize: 40,
                        fontWeight: FontWeight.w700,
                        height: 1.2,
                        color: color,
                      ),
                    ),
                  ),
                  Text(
                    _LocationCard.subFor(loc, onMainYardNetwork, mainYardSsid),
                    style: TextStyle(
                      fontFamily: 'Poppins',
                      fontSize: 13,
                      fontWeight: FontWeight.w500,
                      color: Colors.white.withValues(alpha: 0.82),
                    ),
                  ),
                  const Spacer(),
                  const SizedBox(height: 16),
                  if (!locked)
                    OutlinedButton(
                      onPressed: onChange,
                      style: OutlinedButton.styleFrom(
                        foregroundColor: Colors.white,
                        minimumSize: const Size.fromHeight(52),
                        side: BorderSide(
                          color: Colors.white.withValues(alpha: 0.6),
                        ),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                        textStyle: const TextStyle(
                          fontFamily: 'Poppins',
                          fontSize: 16,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      child: Text(
                        loc == null ? 'Choose location' : 'Change location',
                      ),
                    ),
                ],
              ),
            ),
          ),
          const SizedBox(width: 20),
          Expanded(
            child: Material(
              color: enabled
                  ? AppColors.primaryHover
                  : Colors.white.withValues(alpha: 0.10),
              borderRadius: BorderRadius.circular(22),
              clipBehavior: Clip.antiAlias,
              child: InkWell(
                onTap: onOpen,
                child: Padding(
                  padding: const EdgeInsets.all(22),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          _roundIcon(Icons.local_shipping_outlined, fg),
                          const SizedBox(width: 14),
                          Expanded(child: _caps('PENDING LOADS', soft)),
                          Text(
                            rows == null ? '…' : '${rows.length}',
                            style: TextStyle(
                              fontFamily: 'Poppins',
                              fontSize: 52,
                              fontWeight: FontWeight.w700,
                              height: 1,
                              color: fg,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      Divider(
                        height: 1,
                        color: Colors.white.withValues(alpha: 0.35),
                      ),
                      const SizedBox(height: 10),
                      if (rows == null)
                        Text('Loading…', style: _PendingPanel._line(soft))
                      else if (rows.isEmpty)
                        Text(
                          'No loads waiting',
                          style: _PendingPanel._line(soft),
                        )
                      else ...[
                        for (final l in rows.take(3))
                          _PendingPanel.preview(l, fg, soft),
                        if (rows.length > 3)
                          Text(
                            '+ ${rows.length - 3} more',
                            style: _PendingPanel._line(soft),
                          ),
                      ],
                      const Spacer(),
                      const SizedBox(height: 16),
                      Container(
                        height: 52,
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: enabled
                              ? Colors.white
                              : Colors.white.withValues(alpha: 0.12),
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: Text(
                          enabled ? 'Start picking' : 'Locked',
                          style: TextStyle(
                            fontFamily: 'Poppins',
                            fontSize: 17,
                            fontWeight: FontWeight.w700,
                            color: enabled ? const Color(0xFF0A4F96) : fg,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  static Widget _roundIcon(IconData icon, Color color) => Container(
    width: 52,
    height: 52,
    decoration: BoxDecoration(
      color: Colors.white.withValues(alpha: 0.12),
      shape: BoxShape.circle,
    ),
    child: Icon(icon, color: color, size: 28),
  );

  static Widget _caps(String text, Color color) => Text(
    text,
    style: TextStyle(
      fontFamily: 'Poppins',
      fontSize: 12,
      fontWeight: FontWeight.w600,
      letterSpacing: 2,
      color: color,
    ),
  );
}

/// Style "Location rail": a narrow green location column on the left and the loads
/// themselves on the right — each one a row to tap, which goes straight into that load.
class _RailBoard extends StatelessWidget {
  final PickLocationState? location;
  final bool onMainYardNetwork;
  final String mainYardSsid;
  final VoidCallback onChange;
  final List<PendingLoad>? loads;

  /// Opens Pending Loads — on [loadId] when given. Null while picking is locked.
  final void Function(int? loadId)? onOpen;

  const _RailBoard({
    required this.location,
    required this.onMainYardNetwork,
    required this.mainYardSsid,
    required this.onChange,
    required this.loads,
    required this.onOpen,
  });

  static const int _shown = 4;
  static const Color _mainGreen = Color(0xFF14532D);
  static const Color _otherAmber = Color(0xFF713F12);

  @override
  Widget build(BuildContext context) {
    final loc = location;
    final locked = _LocationCard.isLocked(loc, onMainYardNetwork);
    final enabled = onOpen != null;
    final rows = loads;
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            width: 250,
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
              color: loc == null
                  ? Colors.white.withValues(alpha: 0.10)
                  : loc.auto
                  ? _mainGreen
                  : _otherAmber,
              borderRadius: BorderRadius.circular(22),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Align(
                  alignment: Alignment.centerLeft,
                  child: Icon(
                    Icons.place_outlined,
                    color: Colors.white,
                    size: 30,
                  ),
                ),
                const SizedBox(height: 12),
                _TwinTiles._caps(
                  'PICKING LOCATION',
                  Colors.white.withValues(alpha: 0.85),
                ),
                const SizedBox(height: 2),
                Text(
                  loc == null ? 'NOT SET' : loc.name.toUpperCase(),
                  maxLines: 3,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 32,
                    fontWeight: FontWeight.w700,
                    height: 1.12,
                    color: Colors.white,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  _LocationCard.subFor(loc, onMainYardNetwork, mainYardSsid),
                  style: TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 13,
                    fontWeight: FontWeight.w500,
                    color: Colors.white.withValues(alpha: 0.88),
                  ),
                ),
                const Spacer(),
                const SizedBox(height: 16),
                if (!locked)
                  OutlinedButton(
                    onPressed: onChange,
                    style: OutlinedButton.styleFrom(
                      foregroundColor: Colors.white,
                      minimumSize: const Size.fromHeight(52),
                      side: BorderSide(
                        color: Colors.white.withValues(alpha: 0.7),
                      ),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(14),
                      ),
                      textStyle: const TextStyle(
                        fontFamily: 'Poppins',
                        fontSize: 16,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    child: Text(loc == null ? 'Choose' : 'Change'),
                  ),
              ],
            ),
          ),
          const SizedBox(width: 20),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.baseline,
                  textBaseline: TextBaseline.alphabetic,
                  children: [
                    const Text(
                      'Pending Loads',
                      style: TextStyle(
                        fontFamily: 'Poppins',
                        fontSize: 24,
                        fontWeight: FontWeight.w700,
                        color: Colors.white,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        rows == null
                            ? 'Loading…'
                            : !enabled
                            ? 'Choose a location to unlock'
                            : rows.isEmpty
                            ? 'None waiting'
                            : '${rows.length} waiting · tap a load to pick it',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontFamily: 'Poppins',
                          fontSize: 14,
                          color: Colors.white.withValues(alpha: 0.82),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                for (final l in (rows ?? const <PendingLoad>[]).take(_shown))
                  Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: _loadRow(l, enabled),
                  ),
                const Spacer(),
                ElevatedButton(
                  onPressed: enabled ? () => onOpen!(null) : null,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppColors.primaryHover,
                    foregroundColor: Colors.white,
                    disabledBackgroundColor: Colors.white.withValues(
                      alpha: 0.10,
                    ),
                    disabledForegroundColor: Colors.white.withValues(
                      alpha: 0.55,
                    ),
                    minimumSize: const Size.fromHeight(54),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14),
                    ),
                    textStyle: const TextStyle(
                      fontFamily: 'Poppins',
                      fontSize: 17,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  child: Text(
                    !enabled
                        ? 'Locked'
                        : rows == null || rows.length <= _shown
                        ? 'Open Pending Loads'
                        : 'View all ${rows.length} loads',
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _loadRow(PendingLoad l, bool enabled) {
    final trailer = (l.trailerNo ?? '').trim();
    final haulier = (l.haulierName ?? '').trim();
    final dim = enabled ? 1.0 : 0.5;
    return Material(
      color: Colors.white.withValues(alpha: 0.08),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: BorderSide(color: Colors.white.withValues(alpha: 0.25)),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: enabled ? () => onOpen!(l.id) : null,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
          child: Row(
            children: [
              SizedBox(
                width: 64,
                child: Text(
                  trailer.isEmpty ? '—' : trailer,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                    color: Colors.white.withValues(alpha: dim),
                  ),
                ),
              ),
              Expanded(
                child: Text(
                  haulier.isEmpty ? 'No haulier' : haulier,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 15,
                    color: Colors.white.withValues(alpha: 0.85 * dim),
                  ),
                ),
              ),
              const SizedBox(width: 12),
              SizedBox(
                width: 110,
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(4),
                  child: LinearProgressIndicator(
                    value: l.progress,
                    minHeight: 8,
                    backgroundColor: Colors.white.withValues(alpha: 0.18),
                    valueColor: const AlwaysStoppedAnimation(AppColors.success),
                  ),
                ),
              ),
              SizedBox(
                width: 62,
                child: Text(
                  '${l.pickedPallets}/${l.totalPallets}',
                  textAlign: TextAlign.right,
                  style: TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                    color: Colors.white.withValues(alpha: dim),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// A small, untappable picture of the home screen's middle panels in [style] — the real
/// widgets, drawn with sample data and scaled down — for Settings > Home screen, so a style
/// can be judged before it is chosen.
class HomeStylePreview extends StatelessWidget {
  final HomeStyle style;
  const HomeStylePreview({super.key, required this.style});

  static final _location = PickLocationState(
    id: 0,
    name: 'Main Yard',
    auto: true,
    setAt: DateTime(2026, 1, 1, 7, 45),
  );

  static const _loads = [
    PendingLoad(
      id: 1,
      isOutgoing: true,
      weightIn: 0,
      trailerNo: 'TL5',
      haulierName: 'BD Refrigerated Ltd',
      pickedPallets: 2,
      totalPallets: 3,
    ),
    PendingLoad(
      id: 2,
      isOutgoing: true,
      weightIn: 0,
      trailerNo: 'TL12',
      haulierName: 'McBurney Transport',
      pickedPallets: 0,
      totalPallets: 26,
    ),
    PendingLoad(
      id: 3,
      isOutgoing: true,
      weightIn: 0,
      trailerNo: 'EV3',
      haulierName: 'Evergreen',
      pickedPallets: 14,
      totalPallets: 22,
    ),
    PendingLoad(
      id: 4,
      isOutgoing: true,
      weightIn: 0,
      trailerNo: 'TL8',
      haulierName: 'Surefreight',
      pickedPallets: 0,
      totalPallets: 18,
    ),
    PendingLoad(
      id: 5,
      isOutgoing: true,
      weightIn: 0,
      trailerNo: 'TL2',
      haulierName: 'Montgomery Transport',
      pickedPallets: 0,
      totalPallets: 24,
    ),
  ];

  @override
  Widget build(BuildContext context) {
    final (double width, Widget panels) = switch (style) {
      HomeStyle.twin => (
        900,
        _TwinTiles(
          location: _location,
          onMainYardNetwork: false,
          mainYardSsid: PickLocation.mainYardSsid,
          onChange: () {},
          loads: _loads,
          onOpen: () {},
        ),
      ),
      HomeStyle.rail => (
        980,
        _RailBoard(
          location: _location,
          onMainYardNetwork: false,
          mainYardSsid: PickLocation.mainYardSsid,
          onChange: () {},
          loads: _loads,
          onOpen: (_) {},
        ),
      ),
      HomeStyle.original => (
        560,
        Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _LocationCard(
              location: _location,
              onMainYardNetwork: false,
              mainYardSsid: PickLocation.mainYardSsid,
              onChange: () {},
            ),
            const SizedBox(height: 18),
            _PendingButton(count: _loads.length, onTap: () {}),
          ],
        ),
      ),
    };
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppColors.navy,
        borderRadius: BorderRadius.circular(12),
      ),
      // A picture, not a control: nothing in it takes a tap or is read out.
      child: ExcludeSemantics(
        child: IgnorePointer(
          child: FittedBox(
            fit: BoxFit.contain,
            child: SizedBox(width: width, child: panels),
          ),
        ),
      ),
    );
  }
}

/// The "Original" style's way into picking: one big button with the truck, "Pending Loads"
/// and the count. Greyed and untappable while the tablet has no location.
class _PendingButton extends StatelessWidget {
  final int? count;
  final VoidCallback? onTap;

  const _PendingButton({required this.count, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return ElevatedButton.icon(
      icon: const Icon(Icons.local_shipping_outlined, size: 40),
      label: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Text('Pending Loads'),
          if (count != null) ...[
            const SizedBox(width: 16),
            Container(
              constraints: const BoxConstraints(minWidth: 44),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
              decoration: BoxDecoration(
                color: Colors.white.withValues(alpha: 0.28),
                borderRadius: BorderRadius.circular(20),
              ),
              child: Text(
                '$count',
                textAlign: TextAlign.center,
                style: const TextStyle(
                  fontFamily: 'Poppins',
                  fontSize: 24,
                  fontWeight: FontWeight.w700,
                  color: Colors.white,
                ),
              ),
            ),
          ],
        ],
      ),
      style: ElevatedButton.styleFrom(
        minimumSize: const Size.fromHeight(120),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
        textStyle: const TextStyle(
          fontFamily: 'Poppins',
          fontSize: 28,
          fontWeight: FontWeight.w700,
        ),
      ),
      onPressed: onTap,
    );
  }
}
