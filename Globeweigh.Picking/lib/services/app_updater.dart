import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;

import '../config.dart';
import '../models/update_info.dart';
import 'device_key.dart';

/// Where a release update has got to, for the Update screen.
enum InstallStage {
  idle,
  downloading,
  installing,

  /// Android is showing its own "update this app?" prompt (an unprovisioned tablet).
  confirm,
  failed,
}

class InstallProgress {
  const InstallProgress(this.stage, {this.received = 0, this.total = 0, this.message});

  final InstallStage stage;
  final int received;
  final int total;

  /// Why it failed.
  final String? message;

  /// Download progress from 0 to 1, or null when the size is not known.
  double? get fraction => total > 0 ? (received / total).clamp(0.0, 1.0) : null;
}

/// Installs a full release (an APK queued for this tablet from Device Manager): downloads
/// it with progress in view, then hands it to Android (native AppUpdater.kt), which swaps
/// the app and reopens it. Dart-only patches are Shorebird's — see PatchUpdater.
class AppUpdater {
  AppUpdater._() {
    _channel.setMethodCallHandler(_onNativeStatus);
  }
  static final AppUpdater instance = AppUpdater._();

  static const MethodChannel _channel = MethodChannel('globeweigh/updater');

  final ValueNotifier<InstallProgress> progress =
      ValueNotifier(const InstallProgress(InstallStage.idle));

  bool get busy =>
      progress.value.stage == InstallStage.downloading ||
      progress.value.stage == InstallStage.installing;

  Future<void> downloadAndInstall(UpdateInfo release) async {
    final pkg = release.pendingPackageFileName;
    if (busy || pkg == null) return;
    progress.value = const InstallProgress(InstallStage.downloading);
    final file = File('${Directory.systemTemp.path}/globeweigh-picking-update.apk');
    final client = http.Client();
    try {
      final request = http.Request(
        'GET',
        Uri.parse(
          '${AppConfig.apiBaseUrl}/api/devices/apk?fileName=${Uri.encodeComponent(pkg)}',
        ),
      );
      final key = DeviceKey.value;
      if (key != null) request.headers['X-Device-Key'] = key;
      final response = await client.send(request).timeout(const Duration(seconds: 30));
      if (response.statusCode != 200) {
        throw _UpdateFailure(
          'The server could not supply the update (${response.statusCode}).',
        );
      }
      final total = response.contentLength ?? release.pendingPackageSize ?? 0;
      var received = 0;
      var lastShown = 0;
      final sink = file.openWrite();
      try {
        // A stalled connection gives up after 30 seconds without data instead of hanging.
        await for (final chunk in response.stream.timeout(const Duration(seconds: 30))) {
          sink.add(chunk);
          received += chunk.length;
          // Repaint every 256 KB, not on every chunk.
          if (received - lastShown >= 256 * 1024 || received == total) {
            lastShown = received;
            progress.value = InstallProgress(
              InstallStage.downloading,
              received: received,
              total: total,
            );
          }
        }
      } finally {
        await sink.close();
      }

      progress.value = const InstallProgress(InstallStage.installing);
      await _channel.invokeMethod<void>('install', {
        'path': file.path,
        'sha256': release.pendingPackageSha256,
      });
      // From here Android reports through _onNativeStatus — or simply replaces the app.
    } on PlatformException catch (e) {
      _fail(e.message ?? 'The update could not be installed.');
    } on MissingPluginException {
      _fail('This build cannot install updates.');
    } on _UpdateFailure catch (e) {
      _fail(e.message);
    } on TimeoutException {
      _fail('The download stalled. Check the connection and try again.');
    } catch (_) {
      _fail('The download failed. Check the connection and try again.');
    } finally {
      client.close();
    }
  }

  /// Back from Android's prompt with the app still running: the picker cancelled it.
  void promptDismissed() {
    if (progress.value.stage == InstallStage.confirm) {
      _fail('The update was not installed.');
    }
  }

  void reset() {
    if (!busy) progress.value = const InstallProgress(InstallStage.idle);
  }

  void _fail(String message) {
    progress.value = InstallProgress(InstallStage.failed, message: message);
  }

  Future<void> _onNativeStatus(MethodCall call) async {
    if (call.method != 'status') return;
    final args = call.arguments as Map;
    switch (args['status'] as String) {
      case 'confirm':
        progress.value = const InstallProgress(InstallStage.confirm);
      case 'cancelled':
        _fail('The update was cancelled.');
      case 'failed':
        _fail((args['message'] as String?) ?? 'The update could not be installed.');
      case 'success':
        // Normally never seen: Android has already closed the app to swap in the new one.
        progress.value = const InstallProgress(InstallStage.idle);
    }
  }
}

class _UpdateFailure implements Exception {
  _UpdateFailure(this.message);
  final String message;
}
