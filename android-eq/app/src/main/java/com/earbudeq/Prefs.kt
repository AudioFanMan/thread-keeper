package com.earbudeq

import android.content.Context
import android.content.SharedPreferences
import com.earbudeq.eq.EqBand
import com.earbudeq.eq.EqParser
import com.earbudeq.eq.Widths

/** All settings, in one SharedPreferences file. */
class Prefs(ctx: Context) {
    val sp: SharedPreferences = ctx.applicationContext.getSharedPreferences("eq", Context.MODE_PRIVATE)

    var enabled: Boolean
        get() = sp.getBoolean(K_ENABLED, false)
        set(v) = sp.edit().putBoolean(K_ENABLED, v).apply()
    var deviceAddress: String?
        get() = sp.getString(K_ADDR, null)
        set(v) = sp.edit().putString(K_ADDR, v).apply()
    var deviceName: String?
        get() = sp.getString(K_NAME, null)
        set(v) = sp.edit().putString(K_NAME, v).apply()
    var eqText: String
        get() = sp.getString(K_TEXT, DEFAULT_TEXT) ?: DEFAULT_TEXT
        set(v) = sp.edit().putString(K_TEXT, v).apply()
    /** "verynarrow", "narrow", "medium" or "wide". */
    var defaultSlope: String
        get() = sp.getString(K_SLOPE, "medium") ?: "medium"
        set(v) = sp.edit().putString(K_SLOPE, v).apply()
    /** "global" (whole phone) or "apps" (apps that announce an audio session). */
    var method: String
        get() = sp.getString(K_METHOD, METHOD_GLOBAL) ?: METHOD_GLOBAL
        set(v) = sp.edit().putString(K_METHOD, v).apply()
    /** Short status line written by the service, shown in the app, widget and notification. */
    var status: String
        get() = sp.getString(K_STATUS, "Off") ?: "Off"
        set(v) = sp.edit().putString(K_STATUS, v).apply()
    /** Apply the cuts even when the headphones aren't detected (for testing). */
    var forceTest: Boolean
        get() = sp.getBoolean(K_FORCE, false)
        set(v) = sp.edit().putBoolean(K_FORCE, v).apply()
    var active: Boolean
        get() = sp.getBoolean(K_ACTIVE, false)
        set(v) = sp.edit().putBoolean(K_ACTIVE, v).apply()

    fun defaultWidthOct(): Double = Widths.forName(defaultSlope) ?: Widths.MEDIUM

    fun bands(): List<EqBand> = EqParser.parse(eqText, defaultWidthOct()).bands

    companion object {
        const val K_ENABLED = "enabled"
        const val K_ADDR = "deviceAddress"
        const val K_NAME = "deviceName"
        const val K_TEXT = "eqText"
        const val K_SLOPE = "defaultSlope"
        const val K_METHOD = "method"
        const val K_STATUS = "status"
        const val K_ACTIVE = "active"
        const val K_FORCE = "forceTest"
        const val METHOD_GLOBAL = "global"
        const val METHOD_APPS = "apps"
        val DEFAULT_TEXT = """
            # One cut per line: frequency, cut in dB, optional slope.
            # Slope: very narrow, narrow, medium, wide, or a width in octaves (smaller = steeper).
            # Examples (remove the # to use them):
            # 16k -2
            # 3.5k -4 narrow
            # 8k -3 wide
        """.trimIndent() + "\n"
    }
}
