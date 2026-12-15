package com.earbudeq

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.bluetooth.BluetoothA2dp
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.content.pm.ServiceInfo
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.audiofx.AudioEffect
import android.os.Handler
import android.os.IBinder
import android.os.Looper

/**
 * Runs while the EQ is switched on. Watches the chosen headphones and applies the
 * cuts only while they are connected.
 */
class EqService : Service(), SharedPreferences.OnSharedPreferenceChangeListener {
    private lateinit var prefs: Prefs
    private val engine = EqEngine()
    private var a2dp: BluetoothA2dp? = null
    private var deviceConnected = false
    /** Audio sessions that apps have announced, kept even while the headphones are away. */
    private val openSessions = mutableSetOf<Int>()
    private var receiversOn = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        prefs = Prefs(this)
        createChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Must go foreground promptly on every start, even when we are about to stop.
        goForeground("Starting…")
        if (intent?.action == ACTION_TOGGLE) prefs.enabled = !prefs.enabled
        if (!prefs.enabled) {
            shutdown()
            return START_NOT_STICKY
        }
        startWatching()
        evaluate()
        return START_STICKY
    }

    private fun startWatching() {
        if (receiversOn) return
        receiversOn = true
        prefs.sp.registerOnSharedPreferenceChangeListener(this)
        val bt = IntentFilter().apply {
            addAction(BluetoothA2dp.ACTION_CONNECTION_STATE_CHANGED)
            addAction(BluetoothDevice.ACTION_ACL_DISCONNECTED)
            addAction(BluetoothAdapter.ACTION_STATE_CHANGED)
        }
        registerCompat(btReceiver, bt, exported = false)
        val sessions = IntentFilter().apply {
            addAction(AudioEffect.ACTION_OPEN_AUDIO_EFFECT_CONTROL_SESSION)
            addAction(AudioEffect.ACTION_CLOSE_AUDIO_EFFECT_CONTROL_SESSION)
        }
        registerCompat(sessionReceiver, sessions, exported = true) // sent by music apps
        getSystemService(AudioManager::class.java)?.registerAudioDeviceCallback(audioDevices, handler)
        val mgr = getSystemService(BluetoothManager::class.java)
        try {
            mgr?.adapter?.getProfileProxy(this, object : BluetoothProfile.ServiceListener {
                override fun onServiceConnected(profile: Int, proxy: BluetoothProfile) {
                    a2dp = proxy as BluetoothA2dp
                    evaluate()
                }
                override fun onServiceDisconnected(profile: Int) { a2dp = null; evaluate() }
            }, BluetoothProfile.A2DP)
        } catch (e: SecurityException) {
            prefs.status = "Needs Bluetooth permission — open the app"
        }
    }

    private fun registerCompat(r: BroadcastReceiver, f: IntentFilter, exported: Boolean) {
        registerReceiver(r, f, if (exported) RECEIVER_EXPORTED else RECEIVER_NOT_EXPORTED)
    }

    private val handler = Handler(Looper.getMainLooper())
    private val recheck = Runnable { if (receiversOn) evaluate() }

    private val btReceiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            evaluate()
            handler.removeCallbacks(recheck)
            handler.postDelayed(recheck, 1500)
        }
    }

    private val sessionReceiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            val id = i.getIntExtra(AudioEffect.EXTRA_AUDIO_SESSION, -1)
            if (id <= 0) return
            if (i.action == AudioEffect.ACTION_OPEN_AUDIO_EFFECT_CONTROL_SESSION) {
                openSessions += id
            } else {
                openSessions -= id
                engine.detach(id)
            }
            evaluate()
        }
    }

    override fun onSharedPreferenceChanged(sp: SharedPreferences?, key: String?) {
        when (key) {
            Prefs.K_TEXT, Prefs.K_SLOPE, Prefs.K_ADDR, Prefs.K_METHOD, Prefs.K_FORCE -> {
                if (key == Prefs.K_METHOD) engine.releaseAll()
                evaluate()
            }
        }
    }

    private fun isTargetConnected(): Boolean {
        val outputs = BtInfo.a2dpOutputs(a2dp) + BtInfo.connectedOutputs(this)
        return DeviceMatch.matches(prefs.deviceAddress, prefs.deviceName, outputs)
    }

    /** Fires when any audio output (including LE Audio earbuds) appears or disappears. */
    private val audioDevices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>?) { if (receiversOn) evaluate() }
        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>?) { if (receiversOn) evaluate() }
    }

    /** Decide whether the cuts should be on right now, and make it so. */
    private fun evaluate() {
        val name = prefs.deviceName ?: "your headphones"
        deviceConnected = isTargetConnected()
        val forced = prefs.forceTest && !deviceConnected
        if (forced) deviceConnected = true
        val status: String
        if (prefs.deviceAddress == null && !forced) {
            engine.releaseAll()
            status = "Choose your headphones in the app"
        } else if (!deviceConnected) {
            engine.releaseAll()
            status = "Waiting for $name"
        } else {
            engine.setBands(prefs.bands())
            if (prefs.method == Prefs.METHOD_GLOBAL) {
                engine.detachAll()
                val err = engine.startGlobal()
                status = if (err == null) (if (forced) "TEST: cuts on (earbuds not detected)" else "Active on $name") else "Couldn't start ($err). Try the 'music apps' method."
            } else {
                engine.stopGlobal()
                openSessions.forEach { engine.attach(it) }
                status = (if (forced) "TEST: " else "") + "Active on $name (${engine.sessionCount} app" + (if (engine.sessionCount == 1) ")" else "s)")
            }
        }
        prefs.active = engine.isGlobalOn || engine.sessionCount > 0
        prefs.status = status
        goForeground(status)
        EqState.refreshViews(this)
    }

    private fun shutdown() {
        handler.removeCallbacks(recheck)
        engine.releaseAll()
        if (receiversOn) {
            prefs.sp.unregisterOnSharedPreferenceChangeListener(this)
            unregisterReceiver(btReceiver)
            unregisterReceiver(sessionReceiver)
            getSystemService(AudioManager::class.java)?.unregisterAudioDeviceCallback(audioDevices)
            receiversOn = false
        }
        prefs.active = false
        prefs.status = "Off"
        EqState.refreshViews(this)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        if (receiversOn) shutdown()
        engine.releaseAll()
        super.onDestroy()
    }

    private fun createChannel() {
        val ch = NotificationChannel(CHANNEL, "EQ status", NotificationManager.IMPORTANCE_MIN)
        ch.setShowBadge(false)
        getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
    }

    private fun goForeground(text: String) {
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE
        )
        val off = PendingIntent.getForegroundService(
            this, 1, Intent(this, EqService::class.java).setAction(ACTION_TOGGLE), PendingIntent.FLAG_IMMUTABLE
        )
        val n = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_eq)
            .setContentTitle("Earbud EQ")
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .addAction(Notification.Action.Builder(null, "Turn off", off).build())
            .build()
        startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
    }

    companion object {
        const val ACTION_TOGGLE = "com.earbudeq.TOGGLE"
        const val ACTION_REFRESH = "com.earbudeq.REFRESH"
        private const val CHANNEL = "status"
        private const val NOTIF_ID = 1
    }
}
