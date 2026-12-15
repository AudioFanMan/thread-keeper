package com.earbudeq.eq

/** One cut: centre frequency in Hz, gain in dB (always <= 0), width in octaves. */
data class EqBand(val freqHz: Double, val gainDb: Double, val widthOct: Double)

object Widths {
    const val VERY_NARROW = 1.0 / 6.0
    const val NARROW = 1.0 / 3.0
    const val MEDIUM = 2.0 / 3.0
    const val WIDE = 1.5
    const val MIN = 0.1
    const val MAX = 4.0

    /** "very narrow", "Very-Narrow", "verynarrow", "narrow", "medium", "wide" → octaves; else null. */
    fun forName(name: String): Double? = when (name.lowercase().filter { it.isLetter() }) {
        "verynarrow" -> VERY_NARROW
        "narrow" -> NARROW
        "medium" -> MEDIUM
        "wide" -> WIDE
        else -> null
    }
}
