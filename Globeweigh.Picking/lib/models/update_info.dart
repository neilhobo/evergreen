/// The pending-update info returned by /api/devices/register.
class UpdateInfo {
  final bool pendingUpdate;
  final String? pendingVersion;
  final String? pendingPackageFileName;

  /// The APK's size in bytes and SHA-256 — null from a server that does not send them yet.
  final int? pendingPackageSize;
  final String? pendingPackageSha256;

  /// This tablet's off-site key — only sent on a site-network check-in (see DeviceKey).
  final String? deviceKey;

  const UpdateInfo({
    this.pendingUpdate = false,
    this.pendingVersion,
    this.pendingPackageFileName,
    this.pendingPackageSize,
    this.pendingPackageSha256,
    this.deviceKey,
  });

  factory UpdateInfo.fromJson(Map<String, dynamic> json) => UpdateInfo(
        pendingUpdate: json['pendingUpdate'] as bool? ?? false,
        pendingVersion: json['pendingVersion'] as String?,
        pendingPackageFileName: json['pendingPackageFileName'] as String?,
        pendingPackageSize: (json['pendingPackageSize'] as num?)?.toInt(),
        pendingPackageSha256: json['pendingPackageSha256'] as String?,
        deviceKey: json['deviceKey'] as String?,
      );
}
