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

    /** Band layout handed to the audio effect: [centers] in Hz and each band's upper edge in [cutoffs]. */
    class Grid(val centers: DoubleArray, val cutoffs: FloatArray)

    /**
     * Exactly [total] bands: an even log grid, plus extra bands placed on each cut's centre
     * (and, for the first [SHOULDER_CUTS] cuts, on its shoulders) so narrow cuts land precisely.
     */
    fun grid(bands: List<EqBand>, total: Int): Grid {
        val must = sortedSetOf<Double>()
        bands.forEach { must += it.freqHz }
        if (must.size + 4 * minOf(bands.size, SHOULDER_CUTS) <= total / 2) {
            bands.take(SHOULDER_CUTS).forEach { b ->
                for (k in doubleArrayOf(-0.5, -0.25, 0.25, 0.5)) {
                    val f = b.freqHz * 2.0.pow(k * b.widthOct)
                    if (f in LOW..HIGH) must += f
                }
            }
        }
        val fixed = mergeClose(must.toList().take(total / 2), 0.001)
        val base = bandCenters(maxOf(2, total - fixed.size)).filter { f ->
            fixed.none { kotlin.math.abs(ln(f / it)) < 0.01 }
        }
        val pts = (fixed + base).sorted().toMutableList()
        while (pts.size < total) { // fill the widest (log) gap
            var gi = 0
            var gap = -1.0
            for (i in 0 until pts.size - 1) {
                val g = ln(pts[i + 1] / pts[i])
                if (g > gap) { gap = g; gi = i }
            }
            pts.add(gi + 1, sqrt(pts[gi] * pts[gi + 1]))
        }
        val c = pts.toDoubleArray()
        val cut = FloatArray(c.size) { i -> if (i == c.size - 1) 24000f else sqrt(c[i] * c[i + 1]).toFloat() }
        return Grid(c, cut)
    }

    /** Drop points within [relTol] (relative) of the previous kept one. */
    private fun mergeClose(sorted: List<Double>, relTol: Double): List<Double> {
        val out = mutableListOf<Double>()
        for (f in sorted) if (out.isEmpty() || f / out.last() - 1.0 > relTol) out += f
        return out
    }

    private const val SHOULDER_CUTS = 12

    /** Upper edge of each band: halfway (log scale) to the next centre; the last reaches 24 kHz. */
    fun cutoffs(count: Int): FloatArray {
        val c = bandCenters(count)
        return FloatArray(count) { i -> if (i == count - 1) 24000f else sqrt(c[i] * c[i + 1]).toFloat() }
    }
}
