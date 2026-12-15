import 'dart:async';

import 'package:flutter/material.dart';

import '../services/home_style.dart';
import '../services/scanner.dart';
import '../theme/app_colors.dart';
import 'home_screen.dart' show HomeStylePreview;

/// App settings, opened from the cog on the home screen. Two sections, in a rail down the
/// left: setting up the plug-in handheld scanner, and the home screen's style.
class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  int _section = 0;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.navy,
        foregroundColor: Colors.white,
        title: const Text(
          'Settings',
          style: TextStyle(
            fontFamily: 'Poppins',
            fontSize: 20,
            fontWeight: FontWeight.w700,
            color: Colors.white,
          ),
        ),
      ),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SizedBox(width: 230, child: _rail()),
              const SizedBox(width: 16),
              Expanded(
                child: _section == 0
                    ? const HandheldScannerSetup()
                    : const HomeStyleSettings(),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _rail() {
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _railItem(0, Icons.barcode_reader, 'Handheld scanner'),
          const SizedBox(height: 6),
          _railItem(1, Icons.dashboard_outlined, 'Home screen'),
        ],
      ),
    );
  }

  Widget _railItem(int index, IconData icon, String label) {
    final selected = _section == index;
    return Material(
      color: selected ? AppColors.background : AppColors.surface,
      borderRadius: BorderRadius.circular(12),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => setState(() => _section = index),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 14),
          child: Row(
            children: [
              Icon(icon, color: AppColors.navy, size: 22),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  label,
                  style: const TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                    color: AppColors.textDark,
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

/// Walks someone through programming a Zebra DS3678 (the green handheld) so that it reads
/// only the square Data Matrix pallet label and ignores every other barcode on the pallet —
/// in particular the long 1D barcode printed beside it, which would otherwise beep as a
/// good read and pick nothing.
///
/// The scanner is programmed by scanning Zebra's own setup barcodes (cut from the DS36X8
/// Product Reference Guide), in order: turn every barcode type off, then turn Data Matrix
/// back on. They are shown ONE AT A TIME — the order matters, and two on screen together
/// invite the scanner to read the wrong one. A setup barcode sends nothing to the tablet,
/// so the app cannot see that it was scanned; the person confirms each step by the
/// scanner's beep, and the last step proves the result with a real label.
class HandheldScannerSetup extends StatefulWidget {
  const HandheldScannerSetup({super.key});

  @override
  State<HandheldScannerSetup> createState() => _HandheldScannerSetupState();
}

enum _Step { intro, disableAll, enableDataMatrix, test, undo }

class _HandheldScannerSetupState extends State<HandheldScannerSetup> {
  static const Color _button = Color(0xFF0A6FD1);
  static const Color _good = Color(0xFF15803D);
  static const Color _goodFill = Color(0xFFDCFCE7);
  static const Color _bad = Color(0xFFB42318);
  static const Color _badFill = Color(0xFFFEE4E2);

  _Step _step = _Step.intro;

  // The test step: the last scan that arrived while it was showing.
  StreamSubscription<ScanEvent>? _scanSub;
  ScanEvent? _lastScan;
  int _labelsRead = 0;

  @override
  void initState() {
    super.initState();
    _scanSub = Scanner.instance.events.listen((e) {
      if (!mounted || _step != _Step.test) return;
      setState(() {
        _lastScan = e;
        if (e.isHandheld && _isPalletLabel(e.data)) _labelsRead++;
      });
    });
  }

  @override
  void dispose() {
    _scanSub?.cancel();
    super.dispose();
  }

  static bool _isPalletLabel(String raw) =>
      (Scanner.field(raw, const ['ProdCd:', 'ERRORd:']) ?? '').isNotEmpty &&
      (Scanner.field(raw, const ['UniqueCode:']) ?? '').isNotEmpty;

  void _go(_Step step) => setState(() {
    _step = step;
    _lastScan = null;
    _labelsRead = 0;
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(24, 20, 24, 20),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _heading(),
          const SizedBox(height: 16),
          Expanded(child: _body()),
        ],
      ),
    );
  }

  Widget _heading() {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Set up the handheld scanner',
                style: TextStyle(
                  fontFamily: 'Poppins',
                  fontSize: 22,
                  fontWeight: FontWeight.w700,
                  color: AppColors.textDark,
                  height: 1.2,
                ),
              ),
              SizedBox(height: 2),
              Text(
                'Zebra DS3678  ·  makes it read only the square pallet label',
                style: TextStyle(
                  fontFamily: 'Poppins',
                  fontSize: 14,
                  color: AppColors.textMuted,
                ),
              ),
            ],
          ),
        ),
        if (_step != _Step.intro && _step != _Step.undo) _progress(),
      ],
    );
  }

  // 1 — 2 — 3: where the person is in the three steps.
  Widget _progress() {
    final at = switch (_step) {
      _Step.disableAll => 1,
      _Step.enableDataMatrix => 2,
      _ => 3,
    };
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var n = 1; n <= 3; n++) ...[
          if (n > 1)
            Container(
              width: 28,
              height: 3,
              color: n <= at ? _button : AppColors.borderLight,
            ),
          Container(
            width: 34,
            height: 34,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: n <= at ? _button : AppColors.surface,
              shape: BoxShape.circle,
              border: Border.all(
                color: n <= at ? _button : AppColors.borderPanel,
                width: 2,
              ),
            ),
            child: Text(
              '$n',
              style: TextStyle(
                fontFamily: 'Poppins',
                fontSize: 15,
                fontWeight: FontWeight.w700,
                color: n <= at ? Colors.white : AppColors.textMuted,
              ),
            ),
          ),
        ],
      ],
    );
  }

  Widget _body() {
    switch (_step) {
      case _Step.intro:
        return _intro();
      case _Step.disableAll:
        return _barcodeStep(
          title: 'Step 1 of 3  ·  Scan this code with the handheld',
          asset: 'assets/scanner_setup/disable_all_code_types.png',
          what:
              'This switches off every barcode type. The pallet label is '
              'switched back on in the next step.',
          back: _Step.intro,
          next: _Step.enableDataMatrix,
        );
      case _Step.enableDataMatrix:
        return _barcodeStep(
          title: 'Step 2 of 3  ·  Now scan this code',
          asset: 'assets/scanner_setup/enable_data_matrix.png',
          what:
              'This switches the square pallet label back on, and nothing else.',
          back: _Step.disableAll,
          next: _Step.test,
        );
      case _Step.test:
        return _test();
      case _Step.undo:
        return _barcodeStep(
          title: 'Scan this code to read every barcode type again',
          asset: 'assets/scanner_setup/enable_all_code_types.png',
          what:
              'This puts the scanner back to reading all barcode types, '
              'undoing the setup.',
          back: _Step.intro,
          next: _Step.intro,
          nextLabel: 'Done',
        );
    }
  }

  static const _para = TextStyle(
    fontFamily: 'Poppins',
    fontSize: 16,
    color: AppColors.textDark,
    height: 1.45,
  );

  static const _stepTitle = TextStyle(
    fontFamily: 'Poppins',
    fontSize: 18,
    fontWeight: FontWeight.w700,
    color: AppColors.textDark,
    height: 1.3,
  );

  Widget _intro() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          'Pallet labels carry two barcodes: the square one this app needs, and a '
          'long one it cannot use. Out of the box the handheld reads both, and '
          'beeps for both. After these three steps it reads only the square one, '
          'so a beep always means the pallet was scanned.',
          style: _para,
        ),
        const SizedBox(height: 20),
        const Text('Before you start', style: _stepTitle),
        const SizedBox(height: 8),
        _bullet('Plug the scanner’s cradle into this tablet.'),
        _bullet('Pick the scanner up and pull the trigger once to wake it.'),
        _bullet(
          'You will scan two codes off this screen, one at a time. Hold the '
          'scanner about a hand’s length away.',
        ),
        const Spacer(),
        Row(
          children: [
            TextButton(
              onPressed: () => _go(_Step.undo),
              child: const Text(
                'Undo the setup (read every barcode type again)',
                style: TextStyle(
                  fontFamily: 'Poppins',
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: _button,
                ),
              ),
            ),
            const Spacer(),
            _primary('Start', () => _go(_Step.disableAll)),
          ],
        ),
      ],
    );
  }

  Widget _bullet(String text) => Padding(
    padding: const EdgeInsets.only(bottom: 6),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Padding(
          padding: EdgeInsets.only(top: 9, right: 12),
          child: Icon(Icons.circle, size: 7, color: AppColors.textMuted),
        ),
        Expanded(child: Text(text, style: _para)),
      ],
    ),
  );

  Widget _barcodeStep({
    required String title,
    required String asset,
    required String what,
    required _Step back,
    required _Step next,
    String nextLabel = 'It beeped – next',
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Expanded(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              // The code itself: black on white, sharp-edged, with nothing else near it.
              Container(
                width: 300,
                height: 300,
                padding: const EdgeInsets.all(18),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: AppColors.borderPanel),
                ),
                child: Image.asset(
                  asset,
                  filterQuality: FilterQuality.none,
                  semanticLabel: 'Scanner setup barcode',
                ),
              ),
              const SizedBox(width: 28),
              Expanded(
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: _stepTitle),
                    const SizedBox(height: 10),
                    Text(what, style: _para),
                    const SizedBox(height: 18),
                    _signal(
                      Icons.check_circle,
                      _good,
                      'A quick warbling beep and a green light: it worked.',
                    ),
                    const SizedBox(height: 8),
                    _signal(
                      Icons.replay_circle_filled,
                      _bad,
                      'Any other beep, or nothing: scan the code again.',
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        Row(
          children: [
            _secondary('Back', () => _go(back)),
            const Spacer(),
            _primary(nextLabel, () => _go(next)),
          ],
        ),
      ],
    );
  }

  Widget _signal(IconData icon, Color colour, String text) => Row(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Icon(icon, color: colour, size: 24),
      const SizedBox(width: 10),
      Expanded(child: Text(text, style: _para)),
    ],
  );

  Widget _test() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Text('Step 3 of 3  ·  Check it worked', style: _stepTitle),
        const SizedBox(height: 10),
        _numbered(
          '1',
          'Scan the square code on any pallet label. It should beep, and '
          'show below.',
        ),
        _numbered(
          '2',
          'Scan the long barcode on the same label. Nothing should happen: '
          'no beep, and nothing new below.',
        ),
        const SizedBox(height: 14),
        Expanded(child: _testResult()),
        const SizedBox(height: 14),
        Row(
          children: [
            _secondary('Back', () => _go(_Step.enableDataMatrix)),
            const Spacer(),
            _primary('Done', () => Navigator.of(context).maybePop()),
          ],
        ),
      ],
    );
  }

  Widget _numbered(String n, String text) => Padding(
    padding: const EdgeInsets.only(bottom: 6),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: 26,
          child: Text(
            '$n.',
            style: _para.copyWith(fontWeight: FontWeight.w700),
          ),
        ),
        Expanded(child: Text(text, style: _para)),
      ],
    ),
  );

  // What the last scan on the test step says about the scanner's setup.
  Widget _testResult() {
    final scan = _lastScan;
    late final IconData icon;
    late final Color colour;
    late final Color fill;
    late final String title;
    late final String detail;

    if (scan == null) {
      icon = Icons.barcode_reader;
      colour = AppColors.textMuted;
      fill = AppColors.background;
      title = 'Waiting for a scan…';
      detail = 'Scan a pallet label with the handheld.';
    } else if (!scan.isHandheld) {
      icon = Icons.info;
      colour = AppColors.textMuted;
      fill = AppColors.background;
      title = 'That came from the tablet’s own scanner';
      detail = 'Use the handheld scanner for this check.';
    } else if (_isPalletLabel(scan.data)) {
      icon = Icons.check_circle;
      colour = _good;
      fill = _goodFill;
      title = _labelsRead == 1
          ? 'Pallet label read'
          : 'Pallet label read ($_labelsRead so far)';
      detail =
          'Pallet ${Scanner.field(scan.data, const ['UniqueCode:'])}. '
          'Now try the long barcode: this should not change.';
    } else {
      icon = Icons.error;
      colour = _bad;
      fill = _badFill;
      title = 'The scanner read a barcode it should ignore';
      detail =
          'It sent “${scan.data}”. The setup has not taken: go '
          'back and scan both codes again, waiting for the warbling beep '
          'each time.';
    }

    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: fill,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Row(
        children: [
          Icon(icon, color: colour, size: 46),
          const SizedBox(width: 18),
          Expanded(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 20,
                    fontWeight: FontWeight.w700,
                    color: AppColors.textDark,
                    height: 1.25,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  detail,
                  maxLines: 3,
                  overflow: TextOverflow.ellipsis,
                  style: _para,
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  static const _buttonText = TextStyle(
    fontFamily: 'Poppins',
    fontSize: 17,
    fontWeight: FontWeight.w600,
  );

  Widget _primary(String label, VoidCallback onPressed) => FilledButton(
    onPressed: onPressed,
    style: FilledButton.styleFrom(
      backgroundColor: _button,
      foregroundColor: Colors.white,
      minimumSize: const Size(0, 56),
      padding: const EdgeInsets.symmetric(horizontal: 26),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      textStyle: _buttonText,
    ),
    child: Text(label),
  );

  Widget _secondary(String label, VoidCallback onPressed) => OutlinedButton(
    onPressed: onPressed,
    style: OutlinedButton.styleFrom(
      foregroundColor: AppColors.navy,
      backgroundColor: AppColors.surface,
      side: const BorderSide(color: AppColors.borderPanel),
      minimumSize: const Size(0, 56),
      padding: const EdgeInsets.symmetric(horizontal: 26),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      textStyle: _buttonText,
    ),
    child: Text(label),
  );
}

/// Settings > Home screen: how the two middle panels of the home screen are laid out on
/// this tablet. Each choice carries a small picture of the real thing (sample data). Takes
/// effect as soon as it is tapped.
class HomeStyleSettings extends StatelessWidget {
  const HomeStyleSettings({super.key});

  static const _choices = [
    (
      HomeStyle.original,
      'Original',
      'Picking location on top, with the big Pending Loads button underneath.',
    ),
    (
      HomeStyle.twin,
      'Twin tiles',
      'Location and Pending Loads as two equal tiles side by side, with a '
          'Start picking bar.',
    ),
    (
      HomeStyle.rail,
      'Location rail',
      'A narrow location column on the left and the loads themselves on the right. '
          'Tap a load to go straight into it.',
    ),
  ];

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(24),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
      ),
      child: ValueListenableBuilder<HomeStyle>(
        valueListenable: HomeStylePref.current,
        builder: (context, style, _) => ListView(
          children: [
            const Text(
              'Home screen style',
              style: TextStyle(
                fontFamily: 'Poppins',
                fontSize: 20,
                fontWeight: FontWeight.w700,
                color: AppColors.textDark,
              ),
            ),
            const SizedBox(height: 4),
            const Text(
              'How the picking location and Pending Loads are laid out on this tablet.',
              style: TextStyle(
                fontFamily: 'Poppins',
                fontSize: 14,
                color: AppColors.textMuted,
              ),
            ),
            const SizedBox(height: 18),
            for (final (value, title, detail) in _choices)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Material(
                  color: value == style
                      ? AppColors.background
                      : AppColors.surface,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(14),
                    side: BorderSide(
                      color: value == style
                          ? AppColors.navy
                          : AppColors.borderPanel,
                      width: value == style ? 2 : 1,
                    ),
                  ),
                  clipBehavior: Clip.antiAlias,
                  child: InkWell(
                    onTap: () => HomeStylePref.set(value),
                    child: Padding(
                      padding: const EdgeInsets.all(18),
                      child: Row(
                        children: [
                          Icon(
                            value == style
                                ? Icons.radio_button_checked
                                : Icons.radio_button_unchecked,
                            color: value == style
                                ? AppColors.navy
                                : AppColors.textLight,
                            size: 26,
                          ),
                          const SizedBox(width: 16),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  value == HomeStyle.original
                                      ? '$title (default)'
                                      : title,
                                  style: const TextStyle(
                                    fontFamily: 'Poppins',
                                    fontSize: 17,
                                    fontWeight: FontWeight.w700,
                                    color: AppColors.textDark,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  detail,
                                  style: const TextStyle(
                                    fontFamily: 'Poppins',
                                    fontSize: 14,
                                    color: AppColors.textMuted,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(width: 16),
                          SizedBox(
                            width: 340,
                            height: 150,
                            child: HomeStylePreview(style: value),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
