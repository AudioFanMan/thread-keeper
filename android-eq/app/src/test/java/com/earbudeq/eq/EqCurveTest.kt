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
}
