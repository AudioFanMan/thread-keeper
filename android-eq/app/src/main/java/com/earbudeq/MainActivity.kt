package com.earbudeq

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.bluetooth.BluetoothA2dp
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.widget.Button
import android.widget.CheckBox
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import com.earbudeq.eq.EqParser
import com.earbudeq.eq.Widths

class MainActivity : Activity() {
    private lateinit var prefs: Prefs
    private lateinit var status: TextView
    private lateinit var deviceButton: Button
    private lateinit var editor: EditText
    private lateinit var errors: TextView
    private lateinit var curve: CurveView
    private lateinit var saveButton: Button
    private val slopes = listOf("verynarrow", "narrow", "medium", "wide")
    private val methods = listOf(Prefs.METHOD_GLOBAL, Prefs.METHOD_APPS)

    private val changed = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) { renderState(); renderDetails() }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        setContentView(buildUi())
        askPermissions()
        if (prefs.deviceAddress == null) autoPickDevice()
        renderAll()
    }

    override fun onResume() {
        super.onResume()
        val f = IntentFilter(EqState.ACTION_CHANGED)
        registerReceiver(changed, f, RECEIVER_NOT_EXPORTED)
        if (prefs.enabled && hasBtPermission()) EqState.applyEnabled(this, true)
        renderState()
        connectA2dpForDetails()
        renderDetails()
    }

    override fun onPause() {
        unregisterReceiver(changed)
        super.onPause()
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun heading(t: String) = TextView(this).apply {
        text = t; textSize = 16f; setTypeface(typeface, Typeface.BOLD); setPadding(0, dp(20), 0, dp(4))
    }

    private fun note(t: String) = TextView(this).apply { text = t; textSize = 13f; alpha = 0.75f }

    private fun buildUi(): View {
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(16), dp(20), dp(40))
        }
        col.addView(TextView(this).apply {
            text = "Earbud EQ"; textSize = 26f; setTypeface(typeface, Typeface.BOLD)
        })

        powerButton = Button(this).apply {
            tag = "power"
            textSize = 18f
            setTextColor(Color.WHITE)
            isAllCaps = false
            minHeight = dp(64)
            setOnClickListener { toggle(!prefs.enabled) }
        }
        col.addView(powerButton, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { topMargin = dp(12) })
        status = TextView(this).apply { textSize = 14f; setPadding(0, dp(6), 0, 0) }
        col.addView(status)

        col.addView(heading("Headphones"))
        col.addView(note("The cuts only apply while these are connected. Everything else sounds normal."))
        deviceButton = Button(this).apply { isAllCaps = false; setOnClickListener { pickDevice() } }
        col.addView(deviceButton)
        testBox = CheckBox(this).apply {
            text = "Test: apply the cuts even if the earbuds aren't detected"
            isChecked = prefs.forceTest
            setOnCheckedChangeListener { _, on -> prefs.forceTest = on }
        }
        col.addView(testBox)

        col.addView(heading("Method"))
        col.addView(note(
            "If you hear no change with 'Whole phone', choose 'Music apps only' " +
            "(works with Spotify, YouTube Music, Samsung Music and other apps that support equalizers), " +
            "or turn off Dolby Atmos."
        ))
        col.addView(radios(
            listOf("Whole phone (recommended)" to "method_global", "Music apps only" to "method_apps"),
            methods.indexOf(prefs.method).coerceAtLeast(0)
        ) { i -> prefs.method = methods[i] })

        col.addView(heading("Painful frequencies"))
        col.addView(note(
            "One per line: frequency, then the cut in dB (negative), then an optional slope.\n" +
            "  16k -2            cut 16 kHz by 2 dB\n" +
            "  4k -3 very narrow very steep cut, only right around 4 kHz\n" +
            "  3.5k -4 narrow    steep cut, nearby frequencies barely touched\n" +
            "  8k -3 wide        gentle cut spreading to nearby frequencies\n" +
            "  6k -3 0.5         slope as a width in octaves (0.1–4, smaller = steeper)\n" +
            "Cuts only (max -12 dB each). Lines starting with # are notes."
        ).apply { typeface = Typeface.MONOSPACE; textSize = 12f })
        editor = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or
                InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            typeface = Typeface.MONOSPACE
            textSize = 15f
            gravity = Gravity.TOP
            minLines = 6
            setText(prefs.eqText)
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun afterTextChanged(s: Editable?) = renderPreview()
            })
        }
        col.addView(editor)
        errors = TextView(this).apply { setTextColor(Color.rgb(211, 47, 47)); textSize = 13f }
        col.addView(errors)

        col.addView(heading("Default slope"))
        col.addView(note("Used for lines that don't give their own slope."))
        slopeGroup = radios(
            listOf(
                "Very narrow (very steep, about 1/6 octave)" to "slope_verynarrow",
                "Narrow (steep, about 1/3 octave)" to "slope_narrow",
                "Medium (about 2/3 octave)" to "slope_medium",
                "Wide (gentle, 1.5 octaves)" to "slope_wide"
            ),
            slopes.indexOf(prefs.defaultSlope).coerceAtLeast(0)
        ) { renderPreview() }
        col.addView(slopeGroup)

        col.addView(heading("Preview"))
        curve = CurveView(this)
        col.addView(curve)

        saveButton = Button(this).apply { text = "Save"; setOnClickListener { save() } }
        col.addView(saveButton)

        col.addView(heading("Quick access"))
        col.addView(note(
            "Home screen: long-press an empty spot → Widgets → Earbud EQ.\n" +
            "Quick panel: swipe down twice → tap the pencil/+ (edit) → drag 'Earbud EQ' in."
        ))

        col.addView(heading("Bluetooth details"))
        col.addView(note("If the status says 'Waiting' while your earbuds are playing, screenshot this and send it to Claude."))
        details = TextView(this).apply {
            typeface = Typeface.MONOSPACE; textSize = 12f; setTextIsSelectable(true); setPadding(0, dp(6), 0, dp(6))
        }
        col.addView(details)
        col.addView(Button(this).apply { text = "Refresh details"; isAllCaps = false; setOnClickListener { renderDetails() } })

        return ScrollView(this).apply {
            tag = "root"
            clipToPadding = false
            addView(col)
            keepClearOfSystemBars(this)
        }
    }

    /**
     * Android 15+ draws apps edge to edge: without this the top of the screen sits under the
     * status bar / camera cutout and the bottom under the navigation bar.
     */
    private fun keepClearOfSystemBars(v: View) {
        if (Build.VERSION.SDK_INT < 30) return
        v.setOnApplyWindowInsetsListener { view, insets ->
            val bars = insets.getInsets(
                WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime()
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsets.CONSUMED
        }
    }

    private lateinit var powerButton: Button
    private lateinit var testBox: CheckBox
    private lateinit var details: TextView
    private var a2dp: BluetoothA2dp? = null

    private fun renderDetails() {
        details.text = BtInfo.report(this, a2dp)
    }

    private fun connectA2dpForDetails() {
        if (!hasBtPermission() || a2dp != null) return
        try {
            getSystemService(BluetoothManager::class.java)?.adapter?.getProfileProxy(this, object : BluetoothProfile.ServiceListener {
                override fun onServiceConnected(profile: Int, proxy: BluetoothProfile) {
                    a2dp = proxy as BluetoothA2dp; renderDetails()
                }
                override fun onServiceDisconnected(profile: Int) { a2dp = null }
            }, BluetoothProfile.A2DP)
        } catch (e: SecurityException) { }
    }

    override fun onDestroy() {
        a2dp?.let { getSystemService(BluetoothManager::class.java)?.adapter?.closeProfileProxy(BluetoothProfile.A2DP, it) }
        super.onDestroy()
    }
    private lateinit var slopeGroup: RadioGroup

    private fun radios(items: List<Pair<String, String>>, selected: Int, onPick: (Int) -> Unit) =
        RadioGroup(this).apply {
            orientation = RadioGroup.VERTICAL
            val ids = items.map { (label, t) ->
                val b = RadioButton(this@MainActivity).apply {
                    id = View.generateViewId(); text = label; tag = t; textSize = 15f
                    setPadding(dp(4), dp(8), 0, dp(8))
                }
                addView(b)
                b.id
            }
            check(ids[selected])
            setOnCheckedChangeListener { _, checkedId ->
                val i = ids.indexOf(checkedId)
                if (i >= 0) onPick(i)
            }
        }

    private fun currentSlope(): String {
        val i = (0 until slopeGroup.childCount).firstOrNull { (slopeGroup.getChildAt(it) as RadioButton).isChecked } ?: 2
        return slopes[i]
    }

    private fun renderAll() {
        renderState(); renderPreview()
    }

    private fun renderState() {
        val on = prefs.enabled
        powerButton.text = if (on) "EQ is ON  —  tap to turn off" else "EQ is OFF  —  tap to turn on"
        powerButton.background = GradientDrawable().apply {
            cornerRadius = dp(14).toFloat()
            setColor(if (on) Color.rgb(0, 137, 123) else Color.rgb(97, 97, 97))
        }
        status.text = if (prefs.enabled) prefs.status else "Off — your earbuds sound normal"
        deviceButton.text = prefs.deviceName?.let { "$it  (tap to change)" } ?: "Choose headphones…"
    }

    private fun renderPreview() {
        val width = Widths.forName(currentSlope()) ?: Widths.MEDIUM
        val r = EqParser.parse(editor.text.toString(), width)
        curve.bands = r.bands
        errors.text = r.errors.joinToString("\n")
        val dirty = editor.text.toString() != prefs.eqText || currentSlope() != prefs.defaultSlope
        saveButton.isEnabled = dirty
        saveButton.text = if (dirty) "Save" else "Saved"
    }

    private fun save() {
        prefs.defaultSlope = currentSlope()
        prefs.eqText = editor.text.toString()
        renderPreview()
        val r = EqParser.parse(prefs.eqText, prefs.defaultWidthOct())
        val msg = "Saved ${r.bands.size} cut" + (if (r.bands.size == 1) "" else "s") +
            if (r.errors.isNotEmpty()) " — ${r.errors.size} line(s) ignored" else ""
        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
    }

    private fun toggle(on: Boolean) {
        if (on && !hasBtPermission()) {
            askPermissions(); return
        }
        if (!EqState.applyEnabled(this, on)) {
            Toast.makeText(this, "Couldn't start. Check notifications and Bluetooth permissions.", Toast.LENGTH_LONG).show()
        }
        renderState()
    }

    private fun hasBtPermission() = Build.VERSION.SDK_INT < 31 ||
        checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED

    private fun askPermissions() {
        val want = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= 31) want += Manifest.permission.BLUETOOTH_CONNECT
        if (Build.VERSION.SDK_INT >= 33) want += Manifest.permission.POST_NOTIFICATIONS
        val missing = want.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), 1)
    }

    override fun onRequestPermissionsResult(code: Int, perms: Array<out String>, results: IntArray) {
        if (prefs.deviceAddress == null) autoPickDevice()
        renderState()
    }

    @SuppressLint("MissingPermission")
    private fun bonded(): List<Pair<String, String>> {
        if (!hasBtPermission()) return emptyList()
        val adapter = getSystemService(BluetoothManager::class.java)?.adapter ?: return emptyList()
        return try {
            adapter.bondedDevices.map { BtInfo.displayName(it) to it.address }.sortedBy { it.first.lowercase() }
        } catch (e: SecurityException) {
            emptyList()
        }
    }

    @SuppressLint("MissingPermission")
    private fun bondedKinds(): Map<String, String> = try {
        getSystemService(BluetoothManager::class.java)?.adapter?.bondedDevices.orEmpty().associate {
            it.address to when (it.type) {
                BluetoothDevice.DEVICE_TYPE_CLASSIC -> "music (classic)"
                BluetoothDevice.DEVICE_TYPE_LE -> "low-energy"
                BluetoothDevice.DEVICE_TYPE_DUAL -> "dual"
                else -> "unknown"
            }
        }
    } catch (e: SecurityException) { emptyMap() }

    /** Pre-select the Tonemac N18 if it is paired. */
    private fun autoPickDevice() {
        bonded().firstOrNull { it.first.contains("N18", ignoreCase = true) }?.let { (name, addr) ->
            prefs.deviceName = name; prefs.deviceAddress = addr
        }
    }

    private fun pickDevice() {
        if (!hasBtPermission()) { askPermissions(); return }
        val list = bonded()
        if (list.isEmpty()) {
            Toast.makeText(this, "No paired Bluetooth devices found. Pair your earbuds first.", Toast.LENGTH_LONG).show()
            return
        }
        val connected = BtInfo.connectedOutputs(this) + BtInfo.a2dpOutputs(a2dp)
        fun isOn(p: Pair<String, String>) = DeviceMatch.matches(p.second, p.first, connected)
        val sorted = list.sortedWith(compareByDescending<Pair<String, String>> { isOn(it) }
            .thenByDescending { it.first.contains("N18", ignoreCase = true) })
        val kinds = bondedKinds()
        val dupNames = sorted.groupBy { it.first.lowercase() }.filter { it.value.size > 1 }.keys
        val labels = sorted.map {
            var l = it.first
            if (it.first.lowercase() in dupNames) l += "  · ${kinds[it.second] ?: "?"} …${it.second.takeLast(5)}"
            if (isOn(it)) l += "  (connected now)"
            l
        }
        AlertDialog.Builder(this)
            .setTitle("Which headphones get the EQ? (${sorted.size} paired)")
            .setItems(labels.toTypedArray()) { _, i ->
                prefs.deviceName = sorted[i].first
                prefs.deviceAddress = sorted[i].second
                renderState(); renderDetails()
            }
            .show()
    }
}
