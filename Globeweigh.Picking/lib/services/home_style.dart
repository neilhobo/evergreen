import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// How the two panels in the middle of the home screen (picking location, pending loads)
/// are laid out. Chosen per tablet in Settings > Home screen; [original] unless changed.
enum HomeStyle {
  /// Location above Pending Loads, both full width.
  original,

  /// Two equal tiles side by side.
  twin,

  /// A narrow location column beside the loads themselves, each one tappable.
  rail,
}

class HomeStylePref {
  HomeStylePref._();

  static const _kStyle = 'gw_home_style';
  static final ValueNotifier<HomeStyle> current = ValueNotifier(
    HomeStyle.original,
  );

  static Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    final saved = prefs.getString(_kStyle);
    current.value = HomeStyle.values.firstWhere(
      (s) => s.name == saved,
      orElse: () => HomeStyle.original,
    );
  }

  static Future<void> set(HomeStyle style) async {
    current.value = style;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kStyle, style.name);
  }
}
