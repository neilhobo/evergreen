import 'package:shared_preferences/shared_preferences.dart';

/// The secret the server hands this tablet when it registers on the site network. Sent on
/// every call (X-Device-Key); it is what lets the tablet use the API off site, through the
/// remote connection, where there is no other login. A tablet that has never been on the
/// site network has none, and is refused remotely until it has.
class DeviceKey {
  DeviceKey._();

  static const _kKey = 'gw_device_key';
  static String? value;

  static Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    value = prefs.getString(_kKey);
  }

  static Future<void> save(String? key) async {
    if (key == null || key.isEmpty || key == value) return;
    value = key;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kKey, key);
  }
}
