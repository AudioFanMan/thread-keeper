package com.earbudeq

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.bluetooth.BluetoothManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import com.earbudeq.eq.EqParser

class MainActivity : Activity() {
    private lateinit var prefs: Prefs
    private lateinit var onSwitch: Switch
    private lateinit var status: TextView
    private lateinit var deviceButton: Button
    private lateinit var editor: EditText
    private lateinit var errors: TextView
    private lateinit var curve: CurveView
    private lateinit var saveButton: Button
    private val slopes = listOf("narrow", "medium", "wide")
    private val methods = listOf(Prefs.METHOD_GLOBAL, Prefs.METHOD_APPS)

    private val changed = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) = renderState()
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
            setPadding(dp(20), dp(20), dp(20), dp(40))
        }
        onSwitch = Switch(this).apply {
            text = "Earbud EQ"; textSize = 22f
            setOnClickListener { toggle(isChecked) }
        }
        status = TextView(this).apply { textSize = 14f; setPadding(0, dp(4), 0, 0) }
        col.addView(onSwitch); col.addView(status)

        col.addView(heading("Headphones"))
        col.addView(note("The cuts only apply while these are connected. Everything else sounds normal."))
        deviceButton = Button(this).apply { setOnClickListener { pickDevice() } }
        col.addView(deviceButton)

        col.addView(heading("Painful frequencies"))
        col.addView(note(
            "One per line: frequency, then the cut in dB (negative), then an optional slope.\n" +
            "  16k -2            cut 16 kHz by 2 dB\n" +
            "  3.5k -4 narrow    steep cut, nearby frequencies barely touched\n" +
            "  8k -3 wide        gentle cut spreading to nearby frequencies\n" +
            "  6k -3 0.5         slope as a width in octaves (0.1–4, smaller = steeper)\n" +
            "Cuts only (max -12 dB each). Lines starting with # are notes."
        ).apply { typeface = Typeface.MONOSPACE; textSize = 12f })
        editor = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or
                InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            typeface = Typeface.MONOSPACE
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
        col.addView(spinner(listOf("Narrow (steep, about 1/3 octave)", "Medium (about 2/3 octave)", "Wide (gentle, 1.5 octaves)"),
            slopes.indexOf(prefs.defaultSlope).coerceAtLeast(0)) { renderPreview() }.also { slopeSpinner = it })

        col.addView(heading("Preview"))
        curve = CurveView(this)
        col.addView(curve)

        saveButton = Button(this).apply { text = "Save"; setOnClickListener { save() } }
        col.addView(saveButton)

        col.addView(heading("Method"))
        col.addView(note(
            "Whole phone works for every app on most phones. If you hear no change, try " +
            "'Music apps only': it works with apps that support equalizers (Spotify, YouTube Music, " +
            "Samsung Music…). If Dolby Atmos is on, it may override the whole-phone method."
        ))
        col.addView(spinner(listOf("Whole phone (recommended)", "Music apps only"),
            methods.indexOf(prefs.method).coerceAtLeast(0)) { i -> prefs.method = methods[i] })

        col.addView(heading("Quick access"))
        col.addView(note(
            "Home screen: long-press an empty spot → Widgets → Earbud EQ.\n" +
            "Quick panel: swipe down twice → tap the pencil/+ (edit) → drag 'Earbud EQ' in."
        ))
        return ScrollView(this).apply { addView(col) }
    }

    private lateinit var slopeSpinner: Spinner

    private fun spinner(items: List<String>, selected: Int, onPick: (Int) -> Unit) = Spinner(this).apply {
        adapter = ArrayAdapter(this@MainActivity, android.R.layout.simple_spinner_dropdown_item, items)
        setSelection(selected, false)
        onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(p: AdapterView<*>?, v: View?, pos: Int, id: Long) = onPick(pos)
            override fun onNothingSelected(p: AdapterView<*>?) {}
        }
    }

    private fun currentSlope() = slopes[slopeSpinner.selectedItemPosition.coerceIn(0, 2)]

    private fun renderAll() {
        renderState(); renderPreview()
    }

    private fun renderState() {
        onSwitch.isChecked = prefs.enabled
        status.text = if (prefs.enabled) prefs.status else "Off — your earbuds sound normal"
        deviceButton.text = prefs.deviceName?.let { "$it  (tap to change)" } ?: "Choose headphones…"
    }

    private fun renderPreview() {
        val width = when (currentSlope()) { "narrow" -> 1.0 / 3.0; "wide" -> 1.5; else -> 2.0 / 3.0 }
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
            askPermissions(); onSwitch.isChecked = false; return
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
            adapter.bondedDevices.map { (it.name ?: it.address) to it.address }.sortedBy { it.first.lowercase() }
        } catch (e: SecurityException) {
            emptyList()
        }
    }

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
        AlertDialog.Builder(this)
            .setTitle("Which headphones get the EQ?")
            .setItems(list.map { it.first }.toTypedArray()) { _, i ->
                prefs.deviceName = list[i].first
                prefs.deviceAddress = list[i].second
                renderState()
            }
            .show()
    }
}
