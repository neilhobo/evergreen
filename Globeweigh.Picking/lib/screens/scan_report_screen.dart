import 'package:flutter/material.dart';

import '../services/handheld_session.dart';
import '../theme/app_colors.dart';

/// One product line on the order, for the report's "picked" summary.
class ReportLine {
  final String name;

  /// Bag size, shown small beside the name (null when the line has none).
  final int? size;
  final int picked;
  final int target;
  const ReportLine({
    required this.name,
    this.size,
    required this.picked,
    required this.target,
  });
}

/// The order being picked — the handheld picks one order at a time, in loading order.
class ReportOrder {
  final int id;
  final int orderNo;
  final String loadLabel;
  final String? customer;

  /// Where this order sits in the load's loading order (1-based), and out of how many.
  final int position;
  final int orderCount;
  final List<ReportLine> lines;

  const ReportOrder({
    required this.id,
    required this.orderNo,
    required this.loadLabel,
    this.customer,
    required this.position,
    required this.orderCount,
    required this.lines,
  });

  int get picked => lines.fold<int>(0, (s, l) => s + l.picked);
  int get target => lines.fold<int>(0, (s, l) => s + l.target);
  bool get full => picked >= target;
}

/// What the operator reads when they walk back to the tablet after scanning a load with the
/// handheld: how many scans arrived, how many became picks, and — the point of the screen —
/// the ones that were set aside, each with the decision it needs. Nothing on it blocks the
/// scanner; scans keep landing while it is open and the figures follow them.
///
/// It is also where the order is finished: the handheld can't move on to the next order by
/// itself, so the operator checks this order here, completes it, and carries on scanning.
class ScanReportScreen extends StatefulWidget {
  final HandheldSession session;

  /// The order being picked, with its lines' current counts — null once every order on
  /// the load is completed.
  final ReportOrder? Function() order;

  /// Ask to complete the order being picked (the caller confirms, over this screen).
  final void Function(BuildContext context) onCompleteOrder;

  /// Put an over-pick through after all. Returns null when the pallet was added, otherwise
  /// the reason it wasn't.
  final Future<String?> Function(HandheldIssue issue) onAddOverPick;

  /// Send again a scan that never reached the server.
  final void Function(HandheldIssue issue) onRetry;

  const ScanReportScreen({
    super.key,
    required this.session,
    required this.order,
    required this.onCompleteOrder,
    required this.onAddOverPick,
    required this.onRetry,
  });

  @override
  State<ScanReportScreen> createState() => _ScanReportScreenState();
}

class _ScanReportScreenState extends State<ScanReportScreen> {
  static const Color _button = Color(0xFF0A6FD1);
  static const Color _good = Color(0xFF15803D);
  static const Color _amberText = Color(0xFF92400E);
  static const Color _amberFill = Color(0xFFFFF4E0);
  static const Color _amberLine = Color(0xFFB45309);
  static const Color _redText = Color(0xFFB42318);
  static const Color _redFill = Color(0xFFFEE4E2);

  // The over-pick being sent, and the last refusal per issue (shown on its card).
  int? _sendingId;
  final Map<int, String> _errors = {};

  HandheldSession get _s => widget.session;

  // The order being picked, read afresh on every build.
  ReportOrder? _order;

  String get _subtitle {
    final o = _order;
    if (o == null) return 'Every order on this load is completed';
    return [
      o.loadLabel,
      'Order #${o.orderNo}',
      if (o.orderCount > 1) 'order ${o.position} of ${o.orderCount} to load',
      if ((o.customer ?? '').isNotEmpty) o.customer!,
    ].join('  ·  ');
  }

  static String _time(DateTime? t) {
    if (t == null) return '';
    String two(int n) => n.toString().padLeft(2, '0');
    return '${two(t.hour)}:${two(t.minute)}';
  }

  Future<void> _addOverPick(HandheldIssue issue) async {
    setState(() {
      _sendingId = issue.id;
      _errors.remove(issue.id);
    });
    final error = await widget.onAddOverPick(issue);
    if (!mounted) return;
    setState(() {
      _sendingId = null;
      if (error != null) _errors[issue.id] = error;
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      body: SafeArea(
        child: ListenableBuilder(
          listenable: _s,
          builder: (context, _) {
            final wide = MediaQuery.of(context).size.width >= 900;
            _order = widget.order();
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _header(),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 20),
                  child: _tallies(),
                ),
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(20, 16, 20, 0),
                    child: wide
                        ? Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Expanded(child: _issuesColumn()),
                              const SizedBox(width: 18),
                              SizedBox(width: 360, child: _pickedColumn()),
                            ],
                          )
                        : ListView(
                            children: [
                              _issuesColumn(scrolls: false),
                              const SizedBox(height: 18),
                              _pickedColumn(scrolls: false),
                            ],
                          ),
                  ),
                ),
                _footer(),
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _header() {
    final window = _s.startedAt == null
        ? 'No handheld scans yet'
        : 'Handheld session  ·  ${_time(_s.startedAt)} to ${_time(_s.lastScanAt)}';
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 14, 20, 12),
      child: Row(
        children: [
          SizedBox(
            width: 52,
            height: 52,
            child: OutlinedButton(
              onPressed: () => Navigator.of(context).maybePop(),
              style: OutlinedButton.styleFrom(
                padding: EdgeInsets.zero,
                minimumSize: const Size(52, 52),
                backgroundColor: AppColors.surface,
                side: const BorderSide(color: AppColors.borderPanel),
              ),
              child: const Icon(
                Icons.arrow_back,
                color: AppColors.navy,
                semanticLabel: 'Back to picking',
              ),
            ),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Scan report',
                  style: TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 22,
                    fontWeight: FontWeight.w700,
                    color: AppColors.textDark,
                    height: 1.2,
                  ),
                ),
                Text(
                  _subtitle,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 13,
                    color: AppColors.textMuted,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 12),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
            decoration: BoxDecoration(
              color: AppColors.navy,
              borderRadius: BorderRadius.circular(999),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.barcode_reader, color: Colors.white, size: 18),
                const SizedBox(width: 8),
                Text(
                  window,
                  style: const TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 13,
                    fontWeight: FontWeight.w500,
                    color: Colors.white,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _tallies() {
    final open = _s.openIssues;
    // Same height for all three: the picked tile is the tallest (it carries the bar).
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: _tallyTiles(open),
      ),
    );
  }

  List<Widget> _tallyTiles(int open) {
    return [
      Expanded(
        child: _tally('${_s.scans}', 'scans received', AppColors.textDark),
      ),
      const SizedBox(width: 14),
      Expanded(child: _pickedTally()),
      const SizedBox(width: 14),
      Expanded(
        child: open > 0
            ? _tally(
                '$open',
                open == 1 ? 'needs your attention' : 'need your attention',
                _amberText,
                fill: _amberFill,
                line: _amberLine,
              )
            : _tally('0', 'need attention', _good),
      ),
    ];
  }

  // The handheld's picks, with how far through the order that leaves it: the percentage
  // is the whole order's (every pallet on it, however it was picked), which is the figure
  // the operator wants at a glance from across the cab.
  Widget _pickedTally() {
    final order = _order;
    if (order == null || order.target <= 0) {
      return _tally('${_s.picked}', 'picked', _good);
    }
    final done = order.picked >= order.target;
    // Rounded down, so it only reads 100% when every pallet is on.
    final percent = (order.picked * 100 / order.target).floor().clamp(0, 999);
    final colour = done ? _good : AppColors.textDark;
    return Container(
      padding: const EdgeInsets.fromLTRB(18, 12, 18, 10),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.baseline,
            textBaseline: TextBaseline.alphabetic,
            children: [
              Text(
                '${_s.picked}',
                style: const TextStyle(
                  fontFamily: 'Poppins',
                  fontSize: 44,
                  fontWeight: FontWeight.w700,
                  color: _good,
                  height: 1,
                ),
              ),
              const SizedBox(width: 12),
              const Expanded(
                child: Text(
                  'picked',
                  style: TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 15,
                    fontWeight: FontWeight.w500,
                    color: AppColors.textMuted,
                  ),
                ),
              ),
              Text(
                '$percent%',
                semanticsLabel: '$percent percent of the order picked',
                style: TextStyle(
                  fontFamily: 'Poppins',
                  fontSize: 44,
                  fontWeight: FontWeight.w700,
                  color: colour,
                  height: 1,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          ClipRRect(
            borderRadius: BorderRadius.circular(999),
            child: LinearProgressIndicator(
              value: (order.picked / order.target).clamp(0.0, 1.0),
              minHeight: 8,
              backgroundColor: AppColors.borderLight,
              color: done ? _good : _button,
            ),
          ),
        ],
      ),
    );
  }

  Widget _tally(
    String figure,
    String label,
    Color colour, {
    Color fill = AppColors.surface,
    Color? line,
  }) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
      decoration: BoxDecoration(
        color: fill,
        borderRadius: BorderRadius.circular(16),
        border: line == null ? null : Border.all(color: line, width: 2),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.baseline,
        textBaseline: TextBaseline.alphabetic,
        children: [
          Text(
            figure,
            style: TextStyle(
              fontFamily: 'Poppins',
              fontSize: 44,
              fontWeight: FontWeight.w700,
              color: colour,
              height: 1,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              label,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontFamily: 'Poppins',
                fontSize: 15,
                fontWeight: FontWeight.w500,
                color: line == null ? AppColors.textMuted : colour,
                height: 1.2,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _sectionLabel(String text) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: Text(
      text,
      style: const TextStyle(
        fontFamily: 'Poppins',
        fontSize: 13,
        fontWeight: FontWeight.w600,
        color: AppColors.textMuted,
        letterSpacing: 0.4,
      ),
    ),
  );

  Widget _issuesColumn({bool scrolls = true}) {
    // Newest first within each group; what still needs a decision sits above what's done.
    final open = _s.issues.where((i) => !i.resolved).toList().reversed.toList();
    final done = _s.issues.where((i) => i.resolved).toList().reversed.toList();
    final children = <Widget>[
      _sectionLabel('NEEDS ATTENTION'),
      if (open.isEmpty) _allClear(),
      for (final i in open) ...[_issueCard(i), const SizedBox(height: 10)],
      if (done.isNotEmpty) ...[
        const SizedBox(height: 8),
        _sectionLabel('DEALT WITH  ·  ${done.length}'),
        for (final i in done) ...[_issueCard(i), const SizedBox(height: 10)],
      ],
    ];
    return scrolls
        ? ListView(children: children)
        : Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: children,
          );
  }

  Widget _allClear() {
    final text = !_s.hasScans
        ? 'Scans from the handheld will be listed here.'
        : 'Every handheld scan was picked, or has been dealt with.';
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        children: [
          const Icon(Icons.check_circle, color: _good, size: 30),
          const SizedBox(width: 14),
          Expanded(
            child: Text(
              text,
              style: const TextStyle(
                fontFamily: 'Poppins',
                fontSize: 16,
                fontWeight: FontWeight.w500,
                color: AppColors.textDark,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _issueCard(HandheldIssue i) {
    final product = i.product ?? 'Unknown product';
    final pallet = i.pallet == null ? null : 'Pallet ${i.pallet}';
    final order = i.orderNo == null ? null : 'Order #${i.orderNo}';

    late final String title;
    late final List<String?> facts;
    late final IconData icon;
    Color tint = AppColors.navy;
    Color fill = AppColors.background;
    switch (i.kind) {
      case HandheldIssueKind.overPick:
        title = 'Over-pick: $product';
        facts = [pallet, 'all ${i.target} ordered already picked', order];
        icon = Icons.add;
        tint = _amberText;
        fill = _amberFill;
      case HandheldIssueKind.notOnOrder:
        title = 'Not on this order: $product';
        facts = [
          pallet,
          i.orderNo == null
              ? 'it belongs to another order — not picked'
              : 'it belongs to order #${i.orderNo} — not picked',
        ];
        icon = Icons.swap_horiz;
        tint = _amberText;
        fill = _amberFill;
      case HandheldIssueKind.notOnLoad:
        title = 'Not on this load: $product';
        facts = [pallet, 'not picked — take it back off the trailer'];
        icon = Icons.close;
        tint = _redText;
        fill = _redFill;
      case HandheldIssueKind.duplicate:
        title = 'Scanned twice: $product';
        facts = [pallet, 'already on the load, this scan was ignored'];
        icon = Icons.copy_all_outlined;
      case HandheldIssueKind.orderComplete:
        title = 'No order open: $product';
        facts = [
          pallet,
          order == null ? 'every order is completed' : '$order is completed',
          'not picked',
        ];
        icon = Icons.lock_outline;
        tint = _amberText;
        fill = _amberFill;
      case HandheldIssueKind.unreadable:
        title = 'Label not recognised';
        facts = [i.detail ?? i.raw, 'not picked'];
        icon = Icons.qr_code_2;
        tint = _redText;
        fill = _redFill;
      case HandheldIssueKind.notSent:
        title = 'Not sent: $product';
        facts = [pallet, i.detail ?? 'the server could not be reached'];
        icon = Icons.wifi_off;
        tint = _redText;
        fill = _redFill;
    }

    final error = _errors[i.id];
    final sub = [
      ...facts.whereType<String>(),
      _time(i.at),
    ].join('  ·  ');

    return Opacity(
      opacity: i.resolved ? 0.6 : 1,
      child: Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(16),
        ),
        child: Row(
          children: [
            Container(
              width: 46,
              height: 46,
              decoration: BoxDecoration(
                color: fill,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Icon(icon, color: tint, size: 26),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontFamily: 'Poppins',
                      fontSize: 17,
                      fontWeight: FontWeight.w600,
                      color: AppColors.textDark,
                      height: 1.25,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    sub,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontFamily: 'Poppins',
                      fontSize: 13,
                      color: AppColors.textMuted,
                    ),
                  ),
                  if (error != null) ...[
                    const SizedBox(height: 4),
                    Text(
                      error,
                      style: const TextStyle(
                        fontFamily: 'Poppins',
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: _redText,
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(width: 12),
            if (i.resolved)
              Text(
                i.resolution!,
                style: const TextStyle(
                  fontFamily: 'Poppins',
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: AppColors.textMuted,
                ),
              )
            else
              ..._actions(i),
          ],
        ),
      ),
    );
  }

  List<Widget> _actions(HandheldIssue i) {
    switch (i.kind) {
      case HandheldIssueKind.overPick:
        final sending = _sendingId == i.id;
        return [
          _secondary('Leave off', () => _s.resolve(i, 'Left off')),
          const SizedBox(width: 10),
          _primary(
            sending ? 'Adding…' : 'Add to order',
            sending ? null : () => _addOverPick(i),
          ),
        ];
      case HandheldIssueKind.notOnLoad:
        return [_primary('Taken off', () => _s.resolve(i, 'Taken off'))];
      case HandheldIssueKind.notOnOrder:
        return [_primary('Set aside', () => _s.resolve(i, 'Set aside'))];
      case HandheldIssueKind.notSent:
        return [
          _secondary('Ignore', () => _s.resolve(i, 'Ignored')),
          const SizedBox(width: 10),
          _primary('Send again', () => widget.onRetry(i)),
        ];
      case HandheldIssueKind.duplicate:
      case HandheldIssueKind.orderComplete:
      case HandheldIssueKind.unreadable:
        return [_secondary('OK', () => _s.resolve(i, 'Seen'))];
    }
  }

  static const _actionText = TextStyle(
    fontFamily: 'Poppins',
    fontSize: 15,
    fontWeight: FontWeight.w600,
  );

  Widget _primary(String label, VoidCallback? onPressed) => FilledButton(
    onPressed: onPressed,
    style: FilledButton.styleFrom(
      backgroundColor: _button,
      foregroundColor: Colors.white,
      minimumSize: const Size(0, 48),
      padding: const EdgeInsets.symmetric(horizontal: 18),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      textStyle: _actionText,
    ),
    child: Text(label),
  );

  Widget _secondary(String label, VoidCallback onPressed) => OutlinedButton(
    onPressed: onPressed,
    style: OutlinedButton.styleFrom(
      foregroundColor: AppColors.navy,
      backgroundColor: AppColors.surface,
      side: const BorderSide(color: AppColors.borderPanel),
      minimumSize: const Size(0, 48),
      padding: const EdgeInsets.symmetric(horizontal: 18),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      textStyle: _actionText,
    ),
    child: Text(label),
  );

  Widget _pickedColumn({bool scrolls = true}) {
    final order = _order;
    if (order == null) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [_sectionLabel('ORDERS'), _allOrdersDone()],
      );
    }
    final lines = order.lines;
    final picked = order.picked;
    final target = order.target;
    final shortBy = lines.fold<int>(
      0,
      (s, l) => s + (l.target > l.picked ? l.target - l.picked : 0),
    );

    final rows = Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        children: [
          for (var n = 0; n < lines.length; n++)
            _pickedRow(lines[n], last: n == lines.length - 1),
        ],
      ),
    );
    final note = Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Text(
        shortBy == 0
            ? 'Everything ordered has been picked.'
            : '$shortBy pallet${shortBy == 1 ? '' : 's'} still to pick.',
        style: const TextStyle(
          fontFamily: 'Poppins',
          fontSize: 13,
          color: AppColors.textMuted,
        ),
      ),
    );

    final label = _sectionLabel(
      'ORDER #${order.orderNo}  ·  $picked OF $target',
    );
    return scrolls
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              label,
              Flexible(child: SingleChildScrollView(child: rows)),
              note,
            ],
          )
        : Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [label, rows, note],
          );
  }

  Widget _allOrdersDone() => Container(
    padding: const EdgeInsets.all(18),
    decoration: BoxDecoration(
      color: AppColors.surface,
      borderRadius: BorderRadius.circular(16),
    ),
    child: const Row(
      children: [
        Icon(Icons.check_circle, color: _good, size: 30),
        SizedBox(width: 14),
        Expanded(
          child: Text(
            'Every order on this load is completed.',
            style: TextStyle(
              fontFamily: 'Poppins',
              fontSize: 16,
              fontWeight: FontWeight.w500,
              color: AppColors.textDark,
            ),
          ),
        ),
      ],
    ),
  );

  Widget _pickedRow(ReportLine l, {required bool last}) {
    final full = l.picked >= l.target;
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 10),
      decoration: BoxDecoration(
        border: last
            ? null
            : const Border(bottom: BorderSide(color: AppColors.borderLight)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // The bag size sits beside the name, smaller: several products share a
                // name and differ only by size.
                Text.rich(
                  TextSpan(
                    text: l.name,
                    children: [
                      if (l.size != null)
                        TextSpan(
                          text: '   Size ${l.size}',
                          style: const TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w500,
                            color: AppColors.textMuted,
                          ),
                        ),
                    ],
                  ),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontFamily: 'Poppins',
                    fontSize: 14,
                    fontWeight: full ? FontWeight.w500 : FontWeight.w600,
                    color: AppColors.textDark,
                    height: 1.25,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 10),
          Text(
            '${l.picked} of ${l.target}',
            style: TextStyle(
              fontFamily: 'Poppins',
              fontSize: 15,
              fontWeight: full ? FontWeight.w600 : FontWeight.w700,
              color: full ? _good : _amberText,
            ),
          ),
        ],
      ),
    );
  }

  Widget _footer() {
    final open = _s.openIssues;
    final order = _order;
    // The order is closed from here, once every set-aside scan has been dealt with — the
    // handheld then carries straight on with the next order in loading order.
    final String note;
    if (order == null) {
      note = 'Every order is completed. Finish the load from the pending loads screen.';
    } else if (open > 0) {
      note =
          'Deal with the $open scan${open == 1 ? '' : 's'} above, '
          'then order #${order.orderNo} can be completed.';
    } else if (order.orderCount > order.position) {
      note =
          'Complete order #${order.orderNo} to start scanning the next order '
          'with the handheld.';
    } else {
      note = 'Complete order #${order.orderNo} to finish picking this load.';
    }
    const big = TextStyle(
      fontFamily: 'Poppins',
      fontSize: 17,
      fontWeight: FontWeight.w600,
    );
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 16),
      child: Row(
        children: [
          Expanded(
            child: Text(
              note,
              style: const TextStyle(
                fontFamily: 'Poppins',
                fontSize: 13,
                color: AppColors.textMuted,
              ),
            ),
          ),
          const SizedBox(width: 14),
          OutlinedButton(
            onPressed: () => Navigator.of(context).maybePop(),
            style: OutlinedButton.styleFrom(
              foregroundColor: AppColors.navy,
              backgroundColor: AppColors.surface,
              side: const BorderSide(color: AppColors.borderPanel),
              minimumSize: const Size(0, 56),
              padding: const EdgeInsets.symmetric(horizontal: 22),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(14),
              ),
              textStyle: big,
            ),
            child: const Text('Back to picking'),
          ),
          if (order != null) ...[
            const SizedBox(width: 12),
            FilledButton(
              onPressed: open > 0
                  ? null
                  : () => widget.onCompleteOrder(context),
              style: FilledButton.styleFrom(
                backgroundColor: order.full ? _good : _amberLine,
                foregroundColor: Colors.white,
                disabledBackgroundColor: AppColors.borderPanel,
                disabledForegroundColor: const Color(0xFF334155),
                minimumSize: const Size(0, 56),
                padding: const EdgeInsets.symmetric(horizontal: 22),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
                textStyle: big,
              ),
              child: Text(order.full ? 'Complete order' : 'Complete early'),
            ),
          ],
        ],
      ),
    );
  }
}
