import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Why a handheld scan was set aside instead of picked.
enum HandheldIssueKind {
  /// The order being picked already has all it ordered of this product.
  overPick,

  /// The product is on the load, but not on the order being picked.
  notOnOrder,

  /// The product isn't on any order on this load.
  notOnLoad,

  /// The pallet is already picked onto this load.
  duplicate,

  /// The label didn't parse as a pallet label.
  unreadable,

  /// The order was completed before the scan arrived (or every order on the load is).
  orderComplete,

  /// The server couldn't be reached — the scan was never judged.
  notSent,
}

/// One handheld scan that needs the operator's eyes back at the tablet.
class HandheldIssue {
  final int id;
  final HandheldIssueKind kind;
  final DateTime at;

  /// The label as scanned — kept so an over-pick or an unsent scan can be put through again.
  final String raw;
  final String? pallet;
  final String? product;

  /// The order that was being picked when the scan arrived.
  final int? orderId;

  /// The order number to show: the one being picked or, for [HandheldIssueKind.notOnOrder],
  /// the other order the product is actually on.
  final int? orderNo;

  /// For an over-pick: how full the line already is.
  final int picked;
  final int target;

  /// Extra wording (a connection error, the unreadable text).
  final String? detail;

  /// What the operator decided — null until they have dealt with it.
  String? resolution;

  HandheldIssue({
    required this.id,
    required this.kind,
    required this.at,
    required this.raw,
    this.pallet,
    this.product,
    this.orderId,
    this.orderNo,
    this.picked = 0,
    this.target = 0,
    this.detail,
    this.resolution,
  });

  bool get resolved => resolution != null;

  Map<String, dynamic> toJson() => {
    'id': id,
    'kind': kind.name,
    'at': at.toIso8601String(),
    'raw': raw,
    'pallet': pallet,
    'product': product,
    'orderId': orderId,
    'orderNo': orderNo,
    'picked': picked,
    'target': target,
    'detail': detail,
    'resolution': resolution,
  };

  factory HandheldIssue.fromJson(Map<String, dynamic> j) => HandheldIssue(
    id: j['id'] as int? ?? 0,
    kind: HandheldIssueKind.values.firstWhere(
      (k) => k.name == j['kind'],
      orElse: () => HandheldIssueKind.unreadable,
    ),
    at: DateTime.tryParse(j['at'] as String? ?? '') ?? DateTime.now(),
    raw: j['raw'] as String? ?? '',
    pallet: j['pallet'] as String?,
    product: j['product'] as String?,
    orderId: j['orderId'] as int?,
    orderNo: j['orderNo'] as int?,
    picked: j['picked'] as int? ?? 0,
    target: j['target'] as int? ?? 0,
    detail: j['detail'] as String?,
    resolution: j['resolution'] as String?,
  );
}

/// The record of a load's handheld scanning: how many scans arrived, how many became picks,
/// and the ones that didn't. Nothing here ever stops a scan — it is what the operator reads
/// when they walk back to the tablet.
///
/// Kept on the device (per load), so the report survives the app restarting mid-load. The
/// picks themselves are on the server as always; only the set-aside scans live here.
class HandheldSession extends ChangeNotifier {
  HandheldSession(this.recordId);

  final int recordId;
  DateTime? startedAt;
  DateTime? lastScanAt;
  int scans = 0;
  int picked = 0;
  final List<HandheldIssue> issues = [];
  int _nextId = 1;

  bool get hasScans => scans > 0;
  int get openIssues => issues.where((i) => !i.resolved).length;

  /// Something the report shows changed outside the session (an order was completed).
  void refresh() => notifyListeners();

  static String _key(int recordId) => 'gw_handheld_$recordId';
  static const _keyPrefix = 'gw_handheld_';
  static const _maxAge = Duration(days: 7);

  /// The order this record is about. The handheld picks one order at a time, and the
  /// report is that order's: when picking moves to another order it starts again from
  /// nothing, so the operator never reads the last order's scans as this one's.
  int? orderId;

  /// Point the record at the order now being picked ([id] null once every order on the
  /// load is completed). A change of order wipes the tallies and the set-aside scans.
  void beginOrder(int? id) {
    if (orderId == id) return;
    orderId = id;
    startedAt = null;
    lastScanAt = null;
    scans = 0;
    picked = 0;
    issues.clear();
    _changed();
  }

  /// A scan arrived (whatever becomes of it).
  void countScan() {
    final now = DateTime.now();
    startedAt ??= now;
    lastScanAt = now;
    scans++;
    _changed();
  }

  void countPick() {
    picked++;
    _changed();
  }

  HandheldIssue addIssue({
    required HandheldIssueKind kind,
    required String raw,
    String? pallet,
    String? product,
    int? orderId,
    int? orderNo,
    int picked = 0,
    int target = 0,
    String? detail,
  }) {
    final issue = HandheldIssue(
      id: _nextId++,
      kind: kind,
      at: DateTime.now(),
      raw: raw,
      pallet: pallet,
      product: product,
      orderId: orderId,
      orderNo: orderNo,
      picked: picked,
      target: target,
      detail: detail,
    );
    issues.add(issue);
    _changed();
    return issue;
  }

  void resolve(HandheldIssue issue, String resolution) {
    issue.resolution = resolution;
    _changed();
  }

  void _changed() {
    notifyListeners();
    _save();
  }

  Future<void> _save() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(
        _key(recordId),
        jsonEncode({
          'orderId': orderId,
          'startedAt': startedAt?.toIso8601String(),
          'lastScanAt': lastScanAt?.toIso8601String(),
          'scans': scans,
          'picked': picked,
          'nextId': _nextId,
          'issues': issues.map((i) => i.toJson()).toList(),
        }),
      );
    } catch (_) {
      // The report is a convenience; never let storage trouble get in the way of a scan.
    }
  }

  /// Restore this load's session, if the app was restarted part-way through it. Sessions
  /// for loads nobody has scanned in a week are dropped while we are here.
  Future<void> restore() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      for (final key in prefs.getKeys().where((k) => k.startsWith(_keyPrefix))) {
        if (key == _key(recordId)) continue;
        final last = _lastScan(prefs.getString(key));
        if (last == null || DateTime.now().difference(last) > _maxAge) {
          await prefs.remove(key);
        }
      }
      final text = prefs.getString(_key(recordId));
      if (text == null) return;
      final j = jsonDecode(text) as Map<String, dynamic>;
      orderId = j['orderId'] as int?;
      startedAt = DateTime.tryParse(j['startedAt'] as String? ?? '');
      lastScanAt = DateTime.tryParse(j['lastScanAt'] as String? ?? '');
      scans = j['scans'] as int? ?? 0;
      picked = j['picked'] as int? ?? 0;
      _nextId = j['nextId'] as int? ?? 1;
      issues
        ..clear()
        ..addAll(
          (j['issues'] as List? ?? const []).map(
            (e) => HandheldIssue.fromJson(e as Map<String, dynamic>),
          ),
        );
      notifyListeners();
    } catch (_) {
      // A report that can't be read back simply starts again.
    }
  }

  static DateTime? _lastScan(String? text) {
    if (text == null) return null;
    try {
      final j = jsonDecode(text) as Map<String, dynamic>;
      return DateTime.tryParse(j['lastScanAt'] as String? ?? '');
    } catch (_) {
      return null;
    }
  }
}
