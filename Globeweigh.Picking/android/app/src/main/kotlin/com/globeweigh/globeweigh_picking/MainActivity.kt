package com.globeweigh.globeweigh_picking

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioManager
import android.Manifest
import android.content.pm.PackageManager
import android.media.ToneGenerator
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.KeyEvent
import android.view.WindowManager
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private val shortcutChannelName = "globeweigh/shortcut"
    private val scannerChannelName = "globeweigh/scanner"
    private var scanChannel: MethodChannel? = null
    private var toneGen: ToneGenerator? = null
    // Copies a downloaded release APK to Android's installer off the UI thread.
    private val updateExecutor = java.util.concurrent.Executors.newSingleThreadExecutor()

    // Receives the DataWedge scan broadcast and forwards the decoded data to Flutter.
    private val scanReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val data = intent?.getStringExtra(DataWedge.DATA_EXTRA) ?: return
            if (data.isEmpty()) return
            runOnUiThread { scanChannel?.invokeMethod("onScan", data) }
        }
    }

    // A plug-in keyboard-wedge scanner (USB/Bluetooth HID) — see HidScanner. Its scans go to
    // Flutter under their own method name, so the app knows the operator is scanning away
    // from the tablet (and must not be stopped by a pop-up they cannot see).
    private val hidScanner =
        HidScanner { data -> scanChannel?.invokeMethod("onHandheldScan", data) }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean =
        hidScanner.handle(event) || super.dispatchKeyEvent(event)

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val messenger = flutterEngine.dartExecutor.binaryMessenger

        MethodChannel(messenger, shortcutChannelName).setMethodCallHandler { call, result ->
            when (call.method) {
                "pinToHomeScreen" -> result.success(pinToHomeScreen())
                "getDeviceName" -> result.success(userDeviceName())
                else -> result.notImplemented()
            }
        }

        MethodChannel(messenger, "globeweigh/vnc").setMethodCallHandler { call, result ->
            when (call.method) {
                "isInstalled" -> result.success(VncCompanion.isInstalled(this))
                "start" -> result.success(VncCompanion.start(this))
                else -> result.notImplemented()
            }
        }

        MethodChannel(messenger, "globeweigh/app").setMethodCallHandler { call, result ->
            when (call.method) {
                "getWifi" -> result.success(wifiState())
                "requestWifiNamePermission" -> result.success(requestWifiNamePermission())
                "restart" -> {
                    result.success(null)
                    restartApp()
                }
                "openInternetPanel" -> result.success(openInternetPanel())
                else -> result.notImplemented()
            }
        }

        // In-app release update: Flutter downloads the APK, this installs it (AppUpdater.kt).
        val updaterChannel = MethodChannel(messenger, "globeweigh/updater")
        AppUpdater.onStatus = { status, message ->
            runOnUiThread {
                updaterChannel.invokeMethod("status", mapOf("status" to status, "message" to message))
            }
        }
        updaterChannel.setMethodCallHandler { call, result ->
            when (call.method) {
                "install" -> {
                    val path = call.argument<String>("path") ?: ""
                    val sha256 = call.argument<String>("sha256")
                    updateExecutor.execute {
                        try {
                            AppUpdater.install(applicationContext, path, sha256)
                            runOnUiThread { result.success(null) }
                        } catch (e: Exception) {
                            runOnUiThread {
                                result.error("install", e.message ?: "Could not install the update", null)
                            }
                        }
                    }
                }
                else -> result.notImplemented()
            }
        }

        scanChannel = MethodChannel(messenger, scannerChannelName)
        scanChannel?.setMethodCallHandler { call, result ->
            when (call.method) {
                "playError" -> {
                    playErrorTone()
                    result.success(null)
                }
                // Hold the screen on while a handheld scanning session runs: if the tablet
                // slept, the scans would go nowhere and nobody would be there to notice.
                "keepAwake" -> {
                    if (call.arguments == true) {
                        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    } else {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                    result.success(null)
                }
                else -> result.notImplemented()
            }
        }

        // Provision our DataWedge profile so a fresh device scans with no manual setup.
        DataWedge.configure(this)
    }

    // Relaunch the app in a brand-new process. Shorebird loads a downloaded patch only when
    // the Flutter engine starts, so "restart to update" has to kill the process — a Flutter
    // hot restart would keep the old code. The restart task is handed to the system first;
    // it survives our exit because ActivityManager owns it, and starts us afresh.
    private fun restartApp() {
        val launch = packageManager.getLaunchIntentForPackage(packageName)
            ?: Intent(this, MainActivity::class.java)
        val component = launch.component ?: return
        startActivity(Intent.makeRestartActivityTask(component))
        // A beat for the start request to leave the process before it dies.
        Handler(Looper.getMainLooper()).postDelayed({ Runtime.getRuntime().exit(0) }, 150)
    }

    // Android's own Wi-Fi + mobile-data switches, slid up over the app (Android 10+) so the
    // picker can turn the SIM on or off without leaving it. An ordinary app is not allowed
    // to flip mobile data itself; showing the system's switches is as close as it gets.
    private fun openInternetPanel(): Boolean {
        val candidates = buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                add(Intent(Settings.Panel.ACTION_INTERNET_CONNECTIVITY))
            }
            add(Intent(Settings.ACTION_DATA_ROAMING_SETTINGS))
            add(Intent(Settings.ACTION_WIRELESS_SETTINGS))
        }
        for (intent in candidates) {
            try {
                startActivity(intent)
                return true
            } catch (_: Exception) {
                // This tablet has no such screen: try the next.
            }
        }
        return false
    }

    // Whether the tablet is on Wi-Fi, and that network's name when Android will tell us —
    // it only does with the location permission granted and location switched on; otherwise
    // the name comes back as "<unknown ssid>" and we report it as null.
    private fun wifiState(): Map<String, Any?> {
        var connected = false
        var ssid: String? = null
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val caps = cm.getNetworkCapabilities(cm.activeNetwork)
            connected = caps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
            if (connected) {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
                @Suppress("DEPRECATION")
                val raw = wm.connectionInfo?.ssid?.trim('"')
                if (!raw.isNullOrBlank() && raw != "<unknown ssid>" && raw != "0x") ssid = raw
            }
        } catch (_: Exception) {
            // Best-effort — the Dart side falls back to whether the site server answers.
        }
        return mapOf("connected" to connected, "ssid" to ssid)
    }

    // Asks once for the permission Android wants before it reveals the Wi-Fi name. Returns
    // whether it is already granted; the answer to the prompt is picked up by the next
    // getWifi call.
    private fun requestWifiNamePermission(): Boolean {
        val perm = Manifest.permission.ACCESS_FINE_LOCATION
        if (ContextCompat.checkSelfPermission(this, perm) == PackageManager.PERMISSION_GRANTED) return true
        ActivityCompat.requestPermissions(this, arrayOf(perm), 4711)
        return false
    }

    // Distinct error tone for a bad scan (duplicate pallet, wrong product, etc.).
    private fun playErrorTone() {
        try {
            if (toneGen == null) toneGen = ToneGenerator(AudioManager.STREAM_MUSIC, 100)
            toneGen?.startTone(ToneGenerator.TONE_SUP_ERROR, 500)
        } catch (e: Exception) {
            // Ignore — audio is best-effort.
        }
    }

    override fun onDestroy() {
        try {
            toneGen?.release()
        } catch (_: Exception) {
        }
        toneGen = null
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        // Re-provision each time we come to the foreground (idempotent, self-healing).
        DataWedge.configure(this)
        val filter = IntentFilter(DataWedge.INTENT_ACTION)
        // DataWedge broadcasts from its own process, so the receiver must be exported (API 33+).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(scanReceiver, filter, Context.RECEIVER_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(scanReceiver, filter)
        }
    }

    override fun onPause() {
        try {
            unregisterReceiver(scanReceiver)
        } catch (_: IllegalArgumentException) {
            // not registered — ignore
        }
        hidScanner.reset()
        super.onPause()
    }

    // The name the user set in Settings > About phone > Device name. Zebra/Android stores it
    // in Settings.Global.device_name; fall back to the Bluetooth name, then null (the Dart
    // side then uses model + suffix). Reading these settings needs no permission.
    private fun userDeviceName(): String? {
        val sources = listOf(
            { Settings.Global.getString(contentResolver, Settings.Global.DEVICE_NAME) },
            { Settings.Secure.getString(contentResolver, "bluetooth_name") },
            { Settings.System.getString(contentResolver, "device_name") },
        )
        for (get in sources) {
            val v = try { get() } catch (_: Exception) { null }?.trim()
            if (!v.isNullOrBlank() && !isFactoryName(v)) return v
        }
        return null
    }

    // A never-renamed device reports its factory name — on a Zebra ET40 that's the bare model
    // "ET401", identical on every unit. Registration upserts on device name, so two such
    // tablets would share one Device row (and one would vanish from Device Manager). Treat a
    // factory name as "not set" so the Dart side generates a unique model + suffix instead.
    private fun isFactoryName(name: String): Boolean =
        listOf(Build.MODEL, Build.DEVICE, Build.PRODUCT)
            .any { it != null && it.isNotBlank() && it.trim().equals(name, ignoreCase = true) }

    // Asks the launcher to pin the app's icon to the home screen.
    private fun pinToHomeScreen(): Boolean {
        if (!ShortcutManagerCompat.isRequestPinShortcutSupported(this)) return false

        val launchIntent = (packageManager.getLaunchIntentForPackage(packageName)
            ?: Intent(this, MainActivity::class.java)).apply {
            action = Intent.ACTION_MAIN
        }

        val shortcut = ShortcutInfoCompat.Builder(this, "globeweigh_picking_home")
            .setShortLabel("Globeweigh Picking")
            .setIcon(IconCompat.createWithResource(this, R.mipmap.ic_launcher))
            .setIntent(launchIntent)
            .build()

        return ShortcutManagerCompat.requestPinShortcut(this, shortcut, null)
    }
}
