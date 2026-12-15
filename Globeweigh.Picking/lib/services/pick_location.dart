import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../api/api_client.dart';
import '../config.dart';

/// A stock location a tablet can be picking at (dbo.StockLocation).
class LocationOption {
  final int id;
  final String name;
  final bool isMainYard;
  const LocationOption({
    required this.id,
    required this.name,
    this.isMainYard = false,
  });

  factory LocationOption.fromJson(Map<String, dynamic> j) => LocationOption(
    id: (j['id'] as num?)?.toInt() ?? 0,
    name: j['name'] as String? ?? '',
    isMainYard: j['isMainYard'] as bool? ?? false,
  );

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'isMainYard': isMainYard,
  };
}

/// Where this tablet is picking, and how that was decided.
class PickLocationState {
  final int id;
  final String name;

  /// True when the tablet set itself to the main yard because it was on the site Wi-Fi;
  /// false when a picker chose it.
  final bool auto;
  final String? setBy;
  final DateTime setAt;
  const PickLocationState({
    required this.id,
    required this.name,
    required this.auto,
    this.setBy,
    required this.setAt,
  });

  factory PickLocationState.fromJson(Map<String, dynamic> j) =>
      PickLocationState(
        id: (j['id'] as num?)?.toInt() ?? 0,
        name: j['name'] as String? ?? '',
        auto: j['auto'] as bool? ?? false,
        setBy: j['setBy'] as String?,
        setAt: DateTime.tryParse(j['setAt'] as String? ?? '') ?? DateTime.now(),
      );

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'auto': auto,
    'setBy': setBy,
    'setAt': setAt.toIso8601String(),
  };
}

/// The tablet's picking location. Every tablet has one before it picks, and it is shown on
/// the home screen. The rules:
///
///  * On the site Wi-Fi ([mainYardSsid], "EVG-CORP") the tablet IS at the main yard — it
///    sets itself, with no prompt.
///  * Losing that Wi-Fi changes nothing and says nothing: the location stays as it is.
///  * Otherwise it only changes when a picker chooses another from the home screen.
///
/// Persisted, so it survives restarts. Sent to the server with every call (X-Location-Id)
/// so each pick records the yard it came from.
class PickLocation {
  PickLocation._();

  static const _kState = 'gw_pick_location';
  static const _kOptions = 'gw_pick_locations';
  static const _kSsid = 'gw_main_yard_ssid';
  static const _kAskedPermission = 'gw_wifi_name_permission_asked';
  static const MethodChannel _channel = MethodChannel('globeweigh/app');

  /// The current location, or null when none has been set yet (picking is locked).
  static final ValueNotifier<PickLocationState?> current = ValueNotifier(null);

  /// The locations to choose from — the server's list, cached for when it can't be reached.
  static List<LocationOption> options = const [];

  /// The Wi-Fi name that means "main yard". The server sends it; this is the default.
  static String mainYardSsid = 'EVG-CORP';

  /// True while the tablet is on the main yard's network (as of the last [checkNetwork]).
  /// While it is, the location is the main yard and can't be changed.
  static bool onMainYardNetwork = false;

  static LocationOption? get _mainYard {
    for (final o in options) {
      if (o.isMainYard) return o;
    }
    return null;
  }

  /// Read the saved location and cached list. Call once at startup, before any API call.
  static Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    mainYardSsid = prefs.getString(_kSsid) ?? mainYardSsid;
    try {
      final raw = prefs.getString(_kOptions);
      if (raw != null) {
        options = [
          for (final o in jsonDecode(raw) as List)
            LocationOption.fromJson(o as Map<String, dynamic>),
        ];
      }
      final state = prefs.getString(_kState);
      if (state != null) {
        current.value = PickLocationState.fromJson(
          jsonDecode(state) as Map<String, dynamic>,
        );
      }
    } catch (_) {
      // A corrupt cache just means choosing again.
    }
  }

  /// Fetch the server's location list (best-effort — keeps the cached list on failure).
  static Future<void> refreshOptions(ApiClient api) async {
    try {
      final r = await api.getLocations();
      if (r.locations.isEmpty) return;
      options = r.locations;
      if (r.mainYardSsid.isNotEmpty) mainYardSsid = r.mainYardSsid;
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_kSsid, mainYardSsid);
      await prefs.setString(
        _kOptions,
        jsonEncode([for (final o in options) o.toJson()]),
      );
      // Renamed on the server: keep the label on the home screen in step.
      final cur = current.value;
      if (cur != null) {
        for (final o in options) {
          if (o.id == cur.id && o.name != cur.name) {
            await _set(
              PickLocationState(
                id: cur.id,
                name: o.name,
                auto: cur.auto,
                setBy: cur.setBy,
                setAt: cur.setAt,
              ),
            );
          }
        }
      }
    } catch (_) {
      // Offline or an older server — the cached list stands.
    }
  }

  /// Ask Android (once) for the permission it wants before it will give the Wi-Fi name.
  /// Without it the tablet still works: see [checkNetwork]'s fallback.
  static Future<void> askForWifiNameOnce() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (prefs.getBool(_kAskedPermission) ?? false) return;
      await prefs.setBool(_kAskedPermission, true);
      await _channel.invokeMethod<bool>('requestWifiNamePermission');
    } catch (_) {
      // Not available — the fallback covers it.
    }
  }

  /// Look at the network and, if the tablet is on the main yard's, set it to the main yard.
  /// Never clears or changes the location for any other reason.
  static Future<void> checkNetwork() async {
    var connected = false;
    String? ssid;
    try {
      final wifi = await _channel.invokeMapMethod<String, dynamic>('getWifi');
      connected = wifi?['connected'] as bool? ?? false;
      ssid = wifi?['ssid'] as String?;
    } catch (_) {
      // No native answer (an old shell) — treated as not on Wi-Fi.
    }
    if (ssid != null) {
      onMainYardNetwork =
          ssid.trim().toLowerCase() == mainYardSsid.trim().toLowerCase();
    } else {
      // Android would not give the name (permission refused, or location switched off).
      // On Wi-Fi and talking to the site's own server is the next best proof. Not in a
      // debug build, where a developer's network can reach that server from anywhere.
      onMainYardNetwork = !kDebugMode && connected && AppConfig.onSiteServer;
    }
    if (!onMainYardNetwork) return;
    final main = _mainYard;
    if (main == null) return;
    final cur = current.value;
    if (cur != null && cur.id == main.id && cur.auto) return;
    await _set(
      PickLocationState(
        id: main.id,
        name: main.name,
        auto: true,
        setAt: DateTime.now(),
      ),
    );
  }

  /// A picker chose [option] from the home screen.
  static Future<void> choose(LocationOption option, String? by) => _set(
    PickLocationState(
      id: option.id,
      name: option.name,
      auto: false,
      setBy: by,
      setAt: DateTime.now(),
    ),
  );

  static Future<void> _set(PickLocationState state) async {
    current.value = state;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kState, jsonEncode(state.toJson()));
  }
}
