package com.earbudeq

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceMatchTest {
    private val addr = "AA:BB:CC:DD:EE:FF"
    private val name = "TONEMAC N18"

    @Test fun sameAddressAnyCase() =
        assertTrue(DeviceMatch.matches(addr, name, listOf(DeviceMatch.Output("aa:bb:cc:dd:ee:ff", "Other"))))

    @Test fun differentAddressButSameName() =
        assertTrue(DeviceMatch.matches(addr, name, listOf(DeviceMatch.Output("11:22:33:44:55:66", " Tonemac N18 "))))

    @Test fun nothingConnected() = assertFalse(DeviceMatch.matches(addr, name, emptyList()))

    @Test fun otherHeadphonesOnly() =
        assertFalse(DeviceMatch.matches(addr, name, listOf(DeviceMatch.Output("11:22:33:44:55:66", "Sony WH-1000XM5"))))

    @Test fun blankNamesNeverMatch() =
        assertFalse(DeviceMatch.matches(addr, "", listOf(DeviceMatch.Output("11:22:33:44:55:66", ""))))

    @Test fun noChoiceNeverMatches() =
        assertFalse(DeviceMatch.matches(null, null, listOf(DeviceMatch.Output(addr, name))))
}
