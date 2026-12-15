package com.globeweigh.globeweigh_picking

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import java.io.File
import java.security.MessageDigest

/**
 * Installs a downloaded release APK over the running app (the in-app update).
 *
 * The APK is handed to Android's package installer, which checks it is signed with the same
 * key as the installed app and then replaces it. On Android 12+ a provisioned tablet (see
 * scripts/provision-update.ps1) installs with no prompt; older Android, or a tablet that has
 * not been provisioned, shows its "update this app?" prompt first. When the install finishes
 * Android closes the app and [AppReplacedReceiver] opens the new version.
 */
object AppUpdater {
    /** Set by MainActivity so install progress reaches the Flutter Update screen. */
    @Volatile
    var onStatus: ((status: String, message: String?) -> Unit)? = null

    /**
     * Copies the file to the installer — checking it against [expectedSha256] on the way, when
     * the server supplied one — then asks Android to install it. Call on a background thread;
     * throws if the file is not the one the server described.
     */
    fun install(context: Context, apkPath: String, expectedSha256: String?) {
        val file = File(apkPath)
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            // Lets Android skip its confirmation prompt when it is willing to.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            }
        }
        val sessionId = installer.createSession(params)
        val session = installer.openSession(sessionId)
        try {
            val digest = MessageDigest.getInstance("SHA-256")
            session.openWrite("picking.apk", 0, file.length()).use { out ->
                file.inputStream().use { input ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        digest.update(buffer, 0, read)
                        out.write(buffer, 0, read)
                    }
                }
                session.fsync(out)
            }
            if (!expectedSha256.isNullOrBlank()) {
                val actual = digest.digest().joinToString("") { "%02x".format(it) }
                if (!actual.equals(expectedSha256, ignoreCase = true)) {
                    throw IllegalStateException("The download is damaged (it does not match the release). Try again.")
                }
            }
            val statusIntent = Intent(context, InstallStatusReceiver::class.java)
            // The installer fills in the result extras, so the intent must be mutable (12+).
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or
                (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)
            val pending = PendingIntent.getBroadcast(context, sessionId, statusIntent, flags)
            session.commit(pending.intentSender)
        } catch (e: Exception) {
            session.abandon()
            throw e
        } finally {
            session.close()
            file.delete()
        }
    }
}

/**
 * Android runs this in the NEW version straight after an update replaces the app, and it
 * opens the app again so the picker is not left on the tablet's home screen. Android only
 * allows that when the app has "Display over other apps" (provision-update.ps1 grants it);
 * without it nothing happens and the picker opens the app by hand.
 */
class AppReplacedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
        try {
            context.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Exception) {
            // Not allowed to start from the background: leave it to the picker.
        }
    }
}

class InstallStatusReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                // Android wants the picker to confirm: show its prompt.
                @Suppress("DEPRECATION")
                val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                if (confirm != null) {
                    context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }
                AppUpdater.onStatus?.invoke("confirm", null)
            }
            PackageInstaller.STATUS_SUCCESS -> AppUpdater.onStatus?.invoke("success", null)
            PackageInstaller.STATUS_FAILURE_ABORTED -> AppUpdater.onStatus?.invoke("cancelled", null)
            else -> AppUpdater.onStatus?.invoke(
                "failed",
                intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "Install failed (code $status)"
            )
        }
    }
}
