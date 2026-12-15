import 'dart:async';

import 'package:flutter/material.dart';
import 'package:package_info_plus/package_info_plus.dart';

import '../models/update_info.dart';
import '../services/app_updater.dart';
import '../services/device_registration.dart';
import '../services/patch_updater.dart';
import '../theme/app_colors.dart';

/// What the screen is doing when it is not installing a full release (that part is driven
/// by [AppUpdater.progress]).
enum _Mode {
  checking,
  upToDate,
  checkFailed,

  /// A full release is queued for this tablet: offer it, then download and install.
  release,
  patchDownloading,
  patchRestarting,
  patchFailed,
}

/// The app's own Update page. Opened two ways:
///   - with [release]: a full release is queued — show it, and on "Download and Install"
///     fetch the APK with a progress bar, install it and let the app restart itself;
///   - without: "Check for update" — ask the server for a queued release, then Shorebird
///     for a patch, and carry whichever turns up through to the restart.
class UpdateScreen extends StatefulWidget {
  const UpdateScreen({super.key, this.release});

  final UpdateInfo? release;

  @override
  State<UpdateScreen> createState() => _UpdateScreenState();
}

class _UpdateScreenState extends State<UpdateScreen> with WidgetsBindingObserver {
  final _installer = AppUpdater.instance;
  final _patch = PatchUpdater.instance;

  late _Mode _mode;
  UpdateInfo? _release;
  String? _installed;
  String? _problem;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _installer.reset();
    _installer.progress.addListener(_repaint);
    _release = widget.release;
    _mode = _release != null ? _Mode.release : _Mode.checking;
    if (_release == null) _check();
    PackageInfo.fromPlatform().then((info) {
      if (mounted) setState(() => _installed = info.version);
    }).catchError((_) {});
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _installer.progress.removeListener(_repaint);
    super.dispose();
  }

  void _repaint() {
    if (mounted) setState(() {});
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Back from Android's "update this app?" prompt without it having installed: the
    // picker cancelled, so let them try again.
    if (state == AppLifecycleState.resumed &&
        _installer.progress.value.stage == InstallStage.confirm) {
      Timer(const Duration(seconds: 2), _installer.promptDismissed);
    }
  }

  // A queued release first (it carries any patch's code and more), then a patch.
  Future<void> _check() async {
    setState(() {
      _mode = _Mode.checking;
      _problem = null;
    });
    try {
      final info = await DeviceRegistration.checkNow();
      if (!mounted) return;
      if (info.pendingUpdate && info.pendingPackageFileName != null) {
        setState(() {
          _release = info;
          _mode = _Mode.release;
        });
        return;
      }
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _mode = _Mode.checkFailed;
        _problem = 'Could not reach the server. Check the connection and try again.';
      });
      return;
    }

    // Shorebird gives no download progress, so a patch shows as a busy bar.
    void onPatch() {
      if (mounted && _patch.state.value == PatchState.downloading) {
        setState(() => _mode = _Mode.patchDownloading);
      }
    }

    _patch.state.addListener(onPatch);
    try {
      await _patch.checkAndDownload();
      // A background check was already running: wait for it to settle.
      while (mounted &&
          (_patch.state.value == PatchState.checking ||
              _patch.state.value == PatchState.downloading)) {
        onPatch();
        await Future<void>.delayed(const Duration(milliseconds: 300));
      }
    } finally {
      _patch.state.removeListener(onPatch);
    }
    if (!mounted) return;
    switch (_patch.state.value) {
      case PatchState.restartRequired:
        setState(() => _mode = _Mode.patchRestarting);
        // A beat so "Restart the app" is seen before the screen goes.
        await Future<void>.delayed(const Duration(milliseconds: 1400));
        await PatchUpdater.restartApp();
      case PatchState.failed:
        setState(() {
          _mode = _Mode.patchFailed;
          _problem = _patch.error ?? 'The update could not be downloaded.';
        });
      default:
        setState(() => _mode = _Mode.upToDate);
    }
  }

  static String _mb(int bytes) => '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';

  @override
  Widget build(BuildContext context) {
    final install = _installer.progress.value;
    final isRelease = _mode == _Mode.release;
    final releaseWorking =
        isRelease && (install.stage == InstallStage.downloading || install.stage == InstallStage.installing);
    final releaseBusy = releaseWorking || (isRelease && install.stage == InstallStage.confirm);
    final working = releaseWorking ||
        _mode == _Mode.checking ||
        _mode == _Mode.patchDownloading ||
        _mode == _Mode.patchRestarting;
    final releaseIdle = isRelease && install.stage == InstallStage.idle;
    final releaseFailed = isRelease && install.stage == InstallStage.failed;

    // ---- the slip on the left -------------------------------------------------
    final String heading;
    final String title;
    switch (_mode) {
      case _Mode.release:
        heading = releaseBusy ? 'UPDATING TO' : 'UPDATE AVAILABLE';
        title = 'Version ${_release?.pendingVersion ?? ''}'.trim();
      case _Mode.patchDownloading || _Mode.patchRestarting || _Mode.patchFailed:
        heading = _mode == _Mode.patchFailed ? 'UPDATE AVAILABLE' : 'UPDATING';
        title = _patch.nextPatch != null ? 'Patch ${_patch.nextPatch}' : 'Small update';
      case _Mode.upToDate:
        heading = 'UP TO DATE';
        title = _installed == null ? 'No update waiting' : 'Version $_installed';
      case _Mode.checking || _Mode.checkFailed:
        heading = 'UPDATE';
        title = _mode == _Mode.checking ? 'Checking…' : 'Could not check';
    }
    final installedLine = _installed == null
        ? null
        : 'Installed now: $_installed'
            '${_patch.currentPatch != null ? ' · patch ${_patch.currentPatch}' : ''}';
    final size = _release?.pendingPackageSize;
    final details = [
      if (installedLine != null && _mode != _Mode.upToDate) installedLine,
      if (releaseIdle && size != null) 'Download: ${_mb(size)}',
    ].join('\n');

    // ---- the status on the right ----------------------------------------------
    final Widget status;
    if (releaseFailed || _mode == _Mode.patchFailed || _mode == _Mode.checkFailed) {
      status = _Message(
        icon: Icons.error_outline,
        color: AppColors.error,
        text: (isRelease ? install.message : _problem) ?? 'The update failed.',
      );
    } else if (_mode == _Mode.checking) {
      status = const _Steps([_Step('Checking for an update', _StepState.active)]);
    } else if (_mode == _Mode.upToDate) {
      status = const _Message(
        icon: Icons.check_circle_outline,
        color: AppColors.accent,
        text: 'This tablet has the latest version. There is nothing to install.',
      );
    } else if (releaseIdle) {
      status = const _Message(
        icon: Icons.info_outline,
        color: Colors.white,
        text: 'Loads and scans are kept. The app installs the update and restarts by itself. '
            'If it does not come back, open it from the home screen.',
      );
    } else if (isRelease) {
      final downloading = install.stage == InstallStage.downloading;
      final confirm = install.stage == InstallStage.confirm;
      status = _Steps(
        [
          _Step(downloading ? 'Download' : 'Downloaded',
              downloading ? _StepState.active : _StepState.done),
          _Step(
            'Check and install',
            downloading
                ? _StepState.waiting
                : confirm
                    ? _StepState.done
                    : _StepState.active,
          ),
          if (confirm) const _Step('Confirm on the Android prompt', _StepState.active),
          const _Step('Restart the app', _StepState.waiting),
        ],
        fraction: downloading ? install.fraction : null,
        showBar: downloading,
        barCaption: downloading && install.total > 0
            ? '${_mb(install.received)} of ${_mb(install.total)}'
            : null,
      );
    } else {
      final downloading = _mode == _Mode.patchDownloading;
      status = _Steps(
        [
          _Step(downloading ? 'Download' : 'Downloaded',
              downloading ? _StepState.active : _StepState.done),
          _Step('Restart the app', downloading ? _StepState.waiting : _StepState.active),
        ],
        showBar: downloading,
      );
    }

    // ---- the button -----------------------------------------------------------
    final String label;
    VoidCallback? action;
    if (releaseIdle || releaseFailed) {
      label = releaseFailed ? 'Try Again' : 'Download and Install';
      action = () => _installer.downloadAndInstall(_release!);
    } else if (isRelease) {
      label = install.stage == InstallStage.downloading ? 'Downloading…' : 'Installing…';
    } else if (_mode == _Mode.upToDate) {
      label = 'Done';
      action = () => Navigator.of(context).pop();
    } else if (_mode == _Mode.checkFailed || _mode == _Mode.patchFailed) {
      label = 'Try Again';
      action = _check;
    } else {
      label = switch (_mode) {
        _Mode.patchDownloading => 'Downloading…',
        _Mode.patchRestarting => 'Restarting…',
        _ => 'Checking…',
      };
    }
    final canLeave = !working && !(isRelease && install.stage == InstallStage.confirm);
    final showLater = releaseIdle || releaseFailed || _mode == _Mode.checkFailed || _mode == _Mode.patchFailed;

    return PopScope(
      // Stay here while it downloads and installs so the status is not lost.
      canPop: canLeave,
      child: Scaffold(
        backgroundColor: AppColors.navy,
        body: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(32, 20, 32, 24),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SizedBox(
                  height: 52,
                  child: Row(
                    children: [
                      if (canLeave) ...[
                        IconButton(
                          tooltip: 'Back',
                          iconSize: 26,
                          padding: const EdgeInsets.all(12),
                          icon: const Icon(Icons.arrow_back),
                          style: IconButton.styleFrom(
                            foregroundColor: Colors.white,
                            backgroundColor: Colors.white.withValues(alpha: 0.08),
                          ),
                          onPressed: () => Navigator.of(context).pop(),
                        ),
                        const SizedBox(width: 14),
                      ],
                      const Text(
                        'Update',
                        style: TextStyle(
                          fontFamily: 'Poppins',
                          fontSize: 24,
                          fontWeight: FontWeight.w700,
                          color: Colors.white,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 18),
                Expanded(
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Expanded(
                        child: _Slip(heading: heading, title: title, details: details),
                      ),
                      const SizedBox(width: 22),
                      Expanded(
                        child: Container(
                          padding: const EdgeInsets.all(26),
                          decoration: BoxDecoration(
                            color: AppColors.navyDeep,
                            borderRadius: BorderRadius.circular(16),
                          ),
                          child: Center(child: SingleChildScrollView(child: status)),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 18),
                Row(
                  children: [
                    Expanded(
                      child: ElevatedButton.icon(
                        icon: Icon(
                          _mode == _Mode.upToDate ? Icons.check : Icons.system_update,
                          size: 24,
                        ),
                        label: Text(label),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: AppColors.accent,
                          foregroundColor: AppColors.navyDeep,
                          disabledBackgroundColor: Colors.white.withValues(alpha: 0.14),
                          disabledForegroundColor: Colors.white.withValues(alpha: 0.75),
                          minimumSize: const Size.fromHeight(64),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                          textStyle: const TextStyle(
                            fontFamily: 'Poppins',
                            fontSize: 20,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        onPressed: action,
                      ),
                    ),
                    if (showLater) ...[
                      const SizedBox(width: 16),
                      OutlinedButton(
                        style: OutlinedButton.styleFrom(
                          foregroundColor: Colors.white,
                          minimumSize: const Size(180, 64),
                          side: BorderSide(color: Colors.white.withValues(alpha: 0.5)),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                          textStyle: const TextStyle(
                            fontFamily: 'Poppins',
                            fontSize: 18,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        onPressed: () => Navigator.of(context).pop(),
                        child: const Text('Later'),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The white card on the left: what the update is, and the small print.
class _Slip extends StatelessWidget {
  const _Slip({required this.heading, required this.title, required this.details});

  final String heading;
  final String title;
  final String details;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(26),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
      ),
      child: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              heading,
              style: const TextStyle(
                fontFamily: 'Poppins',
                fontSize: 13,
                fontWeight: FontWeight.w600,
                letterSpacing: 1.5,
                color: AppColors.textMuted,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              title,
              style: const TextStyle(
                fontFamily: 'Poppins',
                fontSize: 32,
                fontWeight: FontWeight.w700,
                height: 1.15,
                color: AppColors.textDark,
              ),
            ),
            if (details.isNotEmpty) ...[
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 16),
                child: Divider(height: 1, thickness: 1, color: AppColors.borderPanel),
              ),
              Text(
                details,
                style: const TextStyle(
                  fontFamily: 'Poppins',
                  fontSize: 15,
                  height: 1.6,
                  color: AppColors.textMuted,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// One line of plain status with an icon (before starting, up to date, or a failure).
class _Message extends StatelessWidget {
  const _Message({required this.icon, required this.color, required this.text});

  final IconData icon;
  final Color color;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, color: color, size: 30),
        const SizedBox(width: 14),
        Expanded(
          child: Text(
            text,
            style: TextStyle(
              fontFamily: 'Poppins',
              fontSize: 17,
              height: 1.5,
              color: Colors.white.withValues(alpha: 0.88),
            ),
          ),
        ),
      ],
    );
  }
}

enum _StepState { waiting, active, done }

class _Step {
  const _Step(this.label, this.state);
  final String label;
  final _StepState state;
}

/// The step list, with the download bar under the first step while it is downloading
/// ([fraction] null = size unknown, shown as a busy bar).
class _Steps extends StatelessWidget {
  const _Steps(this.steps, {this.fraction, this.showBar = false, this.barCaption});

  final List<_Step> steps;
  final double? fraction;
  final bool showBar;
  final String? barCaption;

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var i = 0; i < steps.length; i++) ...[
          if (i > 0) const SizedBox(height: 18),
          Row(
            children: [
              SizedBox(
                width: 28,
                height: 28,
                child: switch (steps[i].state) {
                  _StepState.done =>
                    const Icon(Icons.check_circle, color: AppColors.accent, size: 28),
                  _StepState.active => const Padding(
                      padding: EdgeInsets.all(3),
                      child: CircularProgressIndicator(strokeWidth: 3, color: Colors.white),
                    ),
                  _StepState.waiting => Icon(Icons.radio_button_unchecked,
                      color: Colors.white.withValues(alpha: 0.4), size: 28),
                },
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Text(
                  steps[i].label,
                  style: TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 20,
                    fontWeight:
                        steps[i].state == _StepState.active ? FontWeight.w700 : FontWeight.w400,
                    color: Colors.white.withValues(
                      alpha: steps[i].state == _StepState.waiting ? 0.6 : 1,
                    ),
                  ),
                ),
              ),
              if (i == 0 && showBar && fraction != null)
                Text(
                  '${(fraction! * 100).round()}%',
                  style: const TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 22,
                    fontWeight: FontWeight.w700,
                    color: Colors.white,
                    fontFeatures: [FontFeature.tabularFigures()],
                  ),
                ),
            ],
          ),
          if (i == 0 && showBar) ...[
            const SizedBox(height: 12),
            ClipRRect(
              borderRadius: BorderRadius.circular(8),
              child: LinearProgressIndicator(
                value: fraction,
                minHeight: 16,
                backgroundColor: Colors.white.withValues(alpha: 0.15),
                valueColor: const AlwaysStoppedAnimation(AppColors.accent),
              ),
            ),
            if (barCaption != null) ...[
              const SizedBox(height: 8),
              Text(
                barCaption!,
                style: TextStyle(
                  fontFamily: 'Poppins',
                  fontSize: 14,
                  color: Colors.white.withValues(alpha: 0.7),
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ],
        ],
      ],
    );
  }
}
