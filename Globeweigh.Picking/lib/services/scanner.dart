import 'dart:async';

import 'package:flutter/services.dart';

/// Where a scan came from. The tablet's built-in scanner means the picker is standing at
/// the screen; a plug-in handheld (a USB/Bluetooth keyboard-wedge scanner) means they may
/// be across the yard, unable to see it.
enum ScanSource { integrated, handheld }

class ScanEvent {
  final String data;
  final ScanSource source;
  const ScanEvent(this.data, this.source);

  bool get isHandheld => source == ScanSource.handheld;
}

/// Receives barcode scans from the native side (MainActivity) and exposes them as a
/// broadcast stream: the built-in scanner via the DataWedge intent receiver, a plug-in
/// handheld via HidScanner. DataWedge is auto-provisioned on the native side, so no
/// per-device setup is needed.
class Scanner {
  Scanner._() {
    _channel.setMethodCallHandler((call) async {
      final source = switch (call.method) {
        'onScan' => ScanSource.integrated,
        'onHandheldScan' => ScanSource.handheld,
        _ => null,
      };
      if (source == null) return;
      final data = call.arguments as String?;
      if (data != null && data.isNotEmpty) _controller.add(ScanEvent(data, source));
    });
  }

  static final Scanner instance = Scanner._();

  static const MethodChannel _channel = MethodChannel('globeweigh/scanner');
  final StreamController<ScanEvent> _controller =
      StreamController<ScanEvent>.broadcast();

  /// Every scan, tagged with the scanner it came from.
  Stream<ScanEvent> get events => _controller.stream;

  /// Raw decoded scan strings (e.g. "ProdCd:…Weight:… kgUniqueCode:…"), whatever the source.
  Stream<String> get scans => _controller.stream.map((e) => e.data);

  /// All labelled fields a pallet barcode can carry.
  static const _fields = ['ProdCd:', 'ERRORd:', 'Weight:', 'UniqueCode:'];

  /// Pulls one labelled field out of a raw pallet scan
  /// ("ProdCd:…Weight:… kgUniqueCode:…"). [keys] are the labels accepted for that
  /// field — the product code prints as either "ProdCd:" or "ERRORd:".
  static String? field(String input, List<String> keys) {
    final lower = input.toLowerCase();
    for (final key in keys) {
      final start = lower.indexOf(key.toLowerCase());
      if (start < 0) continue;
      final from = start + key.length;
      var end = input.length;
      for (final other in _fields) {
        if (other.toLowerCase() == key.toLowerCase()) continue;
        final p = lower.indexOf(other.toLowerCase(), from);
        if (p >= 0 && p < end) end = p;
      }
      final v = input.substring(from, end).trim();
      if (v.isNotEmpty) return v;
    }
    return null;
  }

  /// Plays a distinct error tone (for a bad scan — duplicate, wrong product, etc.).
  Future<void> playError() async {
    try {
      await _channel.invokeMethod('playError');
    } catch (_) {
      // best-effort
    }
  }

  /// Holds the screen on (or lets it sleep again) — used while a handheld session runs.
  Future<void> keepAwake(bool on) async {
    try {
      await _channel.invokeMethod('keepAwake', on);
    } catch (_) {
      // best-effort
    }
  }
}
