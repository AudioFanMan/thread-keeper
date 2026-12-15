package com.earbudeq.eq

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class EqParserTest {
    private val def = 2.0 / 3.0
    private fun one(line: String): EqBand {
        val r = EqParser.parse(line, def)
        assertTrue("errors: ${r.errors}", r.errors.isEmpty())
        assertEquals(1, r.bands.size)
        return r.bands[0]
    }

    @Test fun simpleKiloHertz() = assertEquals(EqBand(16000.0, -2.0, def), one("16k -2"))
    @Test fun upperCaseK() = assertEquals(EqBand(16000.0, -2.0, def), one("16K -2"))
    @Test fun plainHertz() = assertEquals(EqBand(16000.0, -2.0, def), one("16000 -2"))
    @Test fun unitsWritten() = assertEquals(EqBand(16000.0, -2.0, def), one("16 kHz -2dB"))
    @Test fun unitsWithSpaces() = assertEquals(EqBand(250.0, -1.5, def), one("250 Hz -1.5 dB"))
    @Test fun noSpaceBeforeSign() = assertEquals(EqBand(16000.0, -2.0, def), one("16k-2"))
    @Test fun commaDecimal() = assertEquals(EqBand(3500.0, -4.0, def), one("3,5k -4"))
    @Test fun narrowWord() = assertEquals(EqBand(3500.0, -4.0, 1.0 / 3.0), one("3.5k -4 narrow"))
    @Test fun wideWord() = assertEquals(EqBand(3500.0, -4.0, 1.5), one("3.5k -4 wide"))
    @Test fun mediumWord() = assertEquals(EqBand(3500.0, -4.0, 2.0 / 3.0), one("3.5k -4 medium"))
    @Test fun veryNarrowTwoWords() = assertEquals(EqBand(4000.0, -3.0, 1.0 / 6.0), one("4k -3 very narrow"))
    @Test fun veryNarrowHyphen() = assertEquals(EqBand(4000.0, -3.0, 1.0 / 6.0), one("4k -3 Very-Narrow"))
    @Test fun veryNarrowOneWord() = assertEquals(EqBand(4000.0, -3.0, 1.0 / 6.0), one("4k -3 verynarrow"))
    @Test fun numericWidth() = assertEquals(EqBand(6000.0, -3.0, 0.5), one("6k -3 0.5"))
    @Test fun clampsDeepCut() = assertEquals(-12.0, one("8k -30").gainDb, 0.0)
    @Test fun clampsWidth() = assertEquals(4.0, one("8k -3 9").widthOct, 0.0)

    @Test fun commentsAndBlanksIgnored() {
        val r = EqParser.parse("# painful bits\n\n16k -2  # sibilance\n  \n", def)
        assertEquals(listOf(EqBand(16000.0, -2.0, def)), r.bands)
        assertTrue(r.errors.isEmpty())
    }

    @Test fun boostRejected() {
        val r = EqParser.parse("16k +2", def)
        assertTrue(r.bands.isEmpty())
        assertEquals(1, r.errors.size)
    }

    @Test fun unsignedPositiveRejected() {
        val r = EqParser.parse("16k 2", def)
        assertTrue(r.bands.isEmpty())
        assertEquals(1, r.errors.size)
    }

    @Test fun outOfRangeFrequencyRejected() {
        val r = EqParser.parse("50k -2\n10 -2", def)
        assertTrue(r.bands.isEmpty())
        assertEquals(2, r.errors.size)
    }

    @Test fun garbageRejectedOthersKept() {
        val r = EqParser.parse("hello\n16k -2\n3k -2 sideways", def)
        assertEquals(1, r.bands.size)
        assertEquals(2, r.errors.size)
        assertTrue(r.errors[0].startsWith("Line 1"))
    }
}
