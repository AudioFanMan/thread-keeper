package com.earbudeq

import android.annotation.SuppressLint
import android.bluetooth.BluetoothA2dp
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build

/** What the phone reports about Bluetooth audio; used for detection and for the details panel. */
object BtInfo {
    private val BT_TYPES: Set<Int> = buildSet {
        add(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP)
        if (Build.VERSION.SDK_INT >= 31) { add(AudioDeviceInfo.TYPE_BLE_HEADSET); add(AudioDeviceInfo.TYPE_BLE_SPEAKER) }
        if (Build.VERSION.SDK_INT >= 33) add(AudioDeviceInfo.TYPE_BLE_BROADCAST)
    }

    fun bluetoothOutputs(ctx: Context): List<AudioDeviceInfo> {
        val am = ctx.getSystemService(AudioManager::class.java) ?: return emptyList()
        return am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).filter { it.type in BT_TYPES }
    }

    fun connectedOutputs(ctx: Context): List<DeviceMatch.Output> =
        bluetoothOutputs(ctx).map { DeviceMatch.Output(it.address, it.productName?.toString()) }

    @SuppressLint("MissingPermission")
    fun a2dpOutputs(a2dp: BluetoothA2dp?): List<DeviceMatch.Output> = try {
        a2dp?.connectedDevices.orEmpty().map { DeviceMatch.Output(it.address, it.name) }
    } catch (e: SecurityException) {
        emptyList()
    }

    @SuppressLint("MissingPermission")
    fun displayName(d: BluetoothDevice): String = try {
        (if (Build.VERSION.SDK_INT >= 30) d.alias else null) ?: d.name ?: d.address
    } catch (e: SecurityException) {
        d.address
    }

    private fun typeName(t: Int) = when (t) {
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> "classic Bluetooth audio (A2DP)"
        26 -> "LE Audio headset"
        27 -> "LE Audio speaker"
        30 -> "LE Audio broadcast"
        else -> "type $t"
    }

    @SuppressLint("MissingPermission")
    fun report(ctx: Context, a2dp: BluetoothA2dp?): String {
        val prefs = Prefs(ctx)
        val sb = StringBuilder()
        val version = try { ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName } catch (e: Exception) { "?" }
        sb.append("App $version, Android ${Build.VERSION.RELEASE} (${Build.MODEL})\n")
        sb.append("Chosen: ${prefs.deviceName ?: "none"} [${prefs.deviceAddress ?: "-"}]\n")
        sb.append("EQ on: ${prefs.enabled}, cuts applied now: ${prefs.active}\nStatus: ${prefs.status}\n\n")
        sb.append("Bluetooth audio outputs right now:\n")
        val outs = bluetoothOutputs(ctx)
        if (outs.isEmpty()) sb.append("  (none)\n")
        outs.forEach { sb.append("  ${it.productName} [${it.address}] — ${typeName(it.type)}\n") }
        sb.append("\nClassic audio (A2DP) connections:\n")
        val a = a2dpOutputs(a2dp)
        if (a2dp == null) sb.append("  (not available yet)\n") else if (a.isEmpty()) sb.append("  (none)\n")
        a.forEach { sb.append("  ${it.name} [${it.address}]\n") }
        sb.append("\nPaired devices:\n")
        try {
            val bonded = ctx.getSystemService(BluetoothManager::class.java)?.adapter?.bondedDevices.orEmpty()
            if (bonded.isEmpty()) sb.append("  (none, or Bluetooth permission missing)\n")
            bonded.forEach { d ->
                val kind = when (d.type) {
                    BluetoothDevice.DEVICE_TYPE_CLASSIC -> "classic"
                    BluetoothDevice.DEVICE_TYPE_LE -> "LE"
                    BluetoothDevice.DEVICE_TYPE_DUAL -> "dual"
                    else -> "unknown"
                }
                sb.append("  ${displayName(d)} (name: ${d.name}) [${d.address}] $kind\n")
            }
        } catch (e: SecurityException) {
            sb.append("  (Bluetooth permission missing)\n")
        }
        return sb.toString()
    }
}
