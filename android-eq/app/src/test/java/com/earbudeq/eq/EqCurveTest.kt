package com.earbudeq.eq

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class EqCurveTest {
    private val med = 2.0 / 3.0

    @Test fun fullCutAtCenter() =
        assertEquals(-2.0, EqCurve.gainAt(16000.0, listOf(EqBand(16000.0, -2.0, med))), 0.05)

    @Test fun nearZeroFarAway() =
        assertEquals(0.0, EqCurve.gainAt(1000.0, listOf(EqBand(16000.0, -2.0, med))), 0.05)

    @Test fun overlappingCutsAdd() =
        assertEquals(-4.0, EqCurve.gainAt(5000.0, listOf(EqBand(5000.0, -2.0, med), EqBand(5000.0, -2.0, med))), 0.05)

    @Test fun narrowFallsFasterThanWide() {
        val f = 5000.0 * Math.pow(2.0, 0.5) // half an octave away
        val narrow = EqCurve.gainAt(f, listOf(EqBand(5000.0, -6.0, 1.0 / 3.0)))
        val wide = EqCurve.gainAt(f, listOf(EqBand(5000.0, -6.0, 1.5)))
        assertTrue("narrow=$narrow wide=$wide", narrow > wide)
        assertTrue(narrow > -2.0)
        assertTrue(wide < -3.0)
    }

    @Test fun totalClamped() {
        val bands = List(5) { EqBand(4000.0, -12.0, med) }
        assertEquals(-24.0, EqCurve.gainAt(4000.0, bands), 0.0)
    }

    @Test fun noBandsIsFlat() = assertEquals(0.0, EqCurve.gainAt(4000.0, emptyList()), 0.0)

    @Test fun cutoffsAscendAndCoverAudio() {
        val c = EqCurve.cutoffs(128)
        assertEquals(128, c.size)
        for (i in 1 until c.size) assertTrue(c[i] > c[i - 1])
        assertTrue(c.last() >= 20000f)
        assertTrue(c.first() < 25f)
    }

    @Test fun centersSitInsideTheirBands() {
        val centers = EqCurve.bandCenters(128)
        val cut = EqCurve.cutoffs(128)
        assertEquals(20.0, centers.first(), 0.01)
        assertEquals(20000.0, centers.last(), 0.5)
        for (i in 1 until 128) assertTrue(centers[i] > cut[i - 1] && centers[i] <= cut[i])
    }

    @Test fun gridHasExactCountAndAscends() {
        val bands = listOf(EqBand(4123.0, -3.0, 1.0 / 6.0), EqBand(160.0, -3.0, 1.0 / 3.0))
        val g = EqCurve.grid(bands, 128)
        assertEquals(128, g.centers.size)
        assertEquals(128, g.cutoffs.size)
        for (i in 1 until 128) {
            assertTrue(g.centers[i] > g.centers[i - 1])
            assertTrue(g.cutoffs[i] > g.cutoffs[i - 1])
            assertTrue(g.centers[i] > g.cutoffs[i - 1] && g.centers[i] <= g.cutoffs[i])
        }
        assertTrue(g.cutoffs.last() >= 20000f)
    }

    @Test fun gridPutsABandExactlyOnEachCut() {
        val bands = listOf(EqBand(4123.0, -3.0, 1.0 / 6.0))
        val g = EqCurve.grid(bands, 128)
        val nearest = g.centers.minByOrNull { Math.abs(it - 4123.0) }!!
        assertEquals(4123.0, nearest, 0.5)
        assertEquals(-3.0, EqCurve.gainAt(nearest, bands), 0.05)
    }

    @Test fun gridStaysExactWithManyCuts() {
        val bands = List(30) { EqBand(100.0 * Math.pow(1.2, it.toDouble()), -2.0, 0.1) }
        val g = EqCurve.grid(bands, 128)
        assertEquals(128, g.centers.size)
        for (b in bands) assertEquals(b.freqHz, g.centers.minByOrNull { Math.abs(it - b.freqHz) }!!, b.freqHz * 0.001)
    }

    @Test fun gridWithNoCutsIsPlainLogSpacing() {
        val g = EqCurve.grid(emptyList(), 64)
        assertEquals(64, g.centers.size)
        assertEquals(20.0, g.centers.first(), 0.01)
        assertEquals(20000.0, g.centers.last(), 0.5)
    }
}
