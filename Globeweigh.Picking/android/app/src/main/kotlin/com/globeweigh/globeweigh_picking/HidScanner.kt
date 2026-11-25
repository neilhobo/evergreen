package com.globeweigh.globeweigh_picking

import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.InputDevice
import android.view.KeyCharacterMap
import android.view.KeyEvent

// Reads a plug-in "keyboard wedge" barcode scanner (USB or Bluetooth HID — e.g. a Zebra DS3678
// on its cradle). Such a scanner is not a DataWedge device: Android sees an external keyboard
// that types the barcode very fast. MainActivity hands every key event here first; keys from an
// external keyboard are swallowed and assembled into one scan, which is delivered through the
// same path as a DataWedge scan. Swallowing matters as much as reading: otherwise the barcode
// would be typed into whatever field has focus and a trailing Enter would press the focused button.
//
// A scan ends on Enter/Tab (if the scanner is set to send a suffix) or after a short silence
// (scanners send no suffix out of the box), so no scanner configuration is needed.
class HidScanner(private val onScan: (String) -> Unit) {
    private val handler = Handler(Looper.getMainLooper())
    private val buffer = StringBuilder()
    private val flushOnSilence = Runnable { flush(minLength = MIN_UNTERMINATED_LENGTH) }

    /** True if the event came from an external keyboard and has been consumed. */
    fun handle(event: KeyEvent): Boolean {
        if (!isExternalKeyboard(event.device)) return false
        if (event.action != KeyEvent.ACTION_DOWN) return true // swallow the key-ups too

        when (event.keyCode) {
            KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER, KeyEvent.KEYCODE_TAB -> {
                handler.removeCallbacks(flushOnSilence)
                flush(minLength = 1)
                return true
            }
        }

        val c = event.getUnicodeChar(event.metaState)
        // 0 = no character (Shift, Ctrl…); the flag marks a dead key, which a scanner never sends.
        if (c != 0 && (c and KeyCharacterMap.COMBINING_ACCENT) == 0) {
            buffer.appendCodePoint(c)
            handler.removeCallbacks(flushOnSilence)
            handler.postDelayed(flushOnSilence, SILENCE_MS)
        }
        return true
    }

    fun reset() {
        handler.removeCallbacks(flushOnSilence)
        buffer.setLength(0)
    }

    private fun flush(minLength: Int) {
        val data = buffer.toString().trim()
        buffer.setLength(0)
        if (data.length >= minLength) onScan(data)
    }

    private fun isExternalKeyboard(device: InputDevice?): Boolean {
        if (device == null || device.isVirtual) return false // on-screen keyboard, adb input
        if (device.sources and InputDevice.SOURCE_KEYBOARD != InputDevice.SOURCE_KEYBOARD) return false
        // The tablet's own buttons (power, volume, scan trigger) are keyboards too, but built in.
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) device.isExternal
        else device.vendorId != 0
    }

    private companion object {
        // A scanner types its characters a few ms apart; this gap means the barcode is finished.
        const val SILENCE_MS = 150L
        // Without a terminating Enter, ignore stray key presses too short to be a label.
        const val MIN_UNTERMINATED_LENGTH = 3
    }
}
