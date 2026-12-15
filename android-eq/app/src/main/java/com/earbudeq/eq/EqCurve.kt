package com.earbudeq.eq

import kotlin.math.ln
import kotlin.math.log10
import kotlin.math.pow
import kotlin.math.sinh
import kotlin.math.sqrt

/** Combined response of several bell-shaped cuts, and the band grid used to apply it. */
object EqCurve {
    const val MIN_TOTAL_DB = -24.0
    private const val LOW = 20.0
    private const val HIGH = 20000.0

    /** Gain in dB at [f] of all [bands] together (cuts add, like a parametric EQ). */
    fun gainAt(f: Double, bands: List<EqBand>): Double {
        var total = 0.0
        for (b in bands) total += bellDb(f, b)
        return maxOf(total, MIN_TOTAL_DB)
    }

    /** Analog peaking-filter magnitude (RBJ cookbook prototype), in dB. */
    private fun bellDb(f: Double, b: EqBand): Double {
        if (b.gainDb == 0.0) return 0.0
        val q = 1.0 / (2.0 * sinh(ln(2.0) / 2.0 * b.widthOct))
        val a = 10.0.pow(b.gainDb / 40.0)
        val x = f / b.freqHz
        val d = 1.0 - x * x
        val num = d * d + (x * a / q).pow(2)
        val den = d * d + (x / (a * q)).pow(2)
        return 10.0 * log10(num / den)
    }

    /** [count] frequencies spaced evenly (on a log scale) from 20 Hz to 20 kHz. */
    fun bandCenters(count: Int): DoubleArray {
        val step = ln(HIGH / LOW) / (count - 1)
        return DoubleArray(count) { LOW * kotlin.math.exp(step * it) }
    }

    /** Upper edge of each band: halfway (log scale) to the next centre; the last reaches 24 kHz. */
    fun cutoffs(count: Int): FloatArray {
        val c = bandCenters(count)
        return FloatArray(count) { i -> if (i == count - 1) 24000f else sqrt(c[i] * c[i + 1]).toFloat() }
    }
}
