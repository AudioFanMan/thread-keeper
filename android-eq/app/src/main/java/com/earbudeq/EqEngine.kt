package com.earbudeq

import android.media.audiofx.DynamicsProcessing
import android.util.Log
import com.earbudeq.eq.EqBand
import com.earbudeq.eq.EqCurve

/** Applies the cut curve with DynamicsProcessing, to the whole output (session 0) or to app sessions. */
class EqEngine {
    private var bandCount = 128
    private var lastBands: List<EqBand> = emptyList()
    private var eq = buildEq(emptyList())
    private var global: DynamicsProcessing? = null
    private val perSession = mutableMapOf<Int, DynamicsProcessing>()

    val isGlobalOn get() = global != null
    val sessionCount get() = perSession.size

    fun setBands(bands: List<EqBand>) {
        eq = buildEq(bands)
        global?.let { safely { it.setPreEqAllChannelsTo(eq) } }
        perSession.values.forEach { dp -> safely { dp.setPreEqAllChannelsTo(eq) } }
    }

    /** Returns null on success, or the reason it failed. */
    fun startGlobal(): String? {
        if (global != null) return null
        return try {
            global = create(0)
            null
        } catch (e: Exception) {
            Log.w(TAG, "global effect failed", e)
            e.message ?: e.javaClass.simpleName
        }
    }

    fun stopGlobal() {
        global?.let { safely { it.release() } }
        global = null
    }

    fun attach(session: Int): String? {
        if (session <= 0 || perSession.containsKey(session)) return null
        return try {
            perSession[session] = create(session)
            null
        } catch (e: Exception) {
            Log.w(TAG, "session $session failed", e)
            e.message ?: e.javaClass.simpleName
        }
    }

    fun detach(session: Int) {
        perSession.remove(session)?.let { safely { it.release() } }
    }

    fun detachAll() {
        perSession.values.forEach { safely { it.release() } }
        perSession.clear()
    }

    fun releaseAll() {
        stopGlobal()
        detachAll()
    }

    private fun create(session: Int): DynamicsProcessing {
        val dp = try {
            DynamicsProcessing(Int.MAX_VALUE, session, config())
        } catch (e: Exception) {
            if (bandCount == 64) throw e
            bandCount = 64 // some devices limit the band count; retry coarser
            eq = rebuild()
            DynamicsProcessing(Int.MAX_VALUE, session, config())
        }
        dp.enabled = true
        return dp
    }

    private fun rebuild() = buildEq(lastBands)

    private fun config() = DynamicsProcessing.Config.Builder(
        DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION,
        2, true, bandCount, false, 0, false, 0, false
    ).setPreEqAllChannelsTo(eq).build()

    private fun buildEq(bands: List<EqBand>): DynamicsProcessing.Eq {
        lastBands = bands
        val grid = EqCurve.grid(bands, bandCount)
        val centers = grid.centers
        val cutoffs = grid.cutoffs
        val e = DynamicsProcessing.Eq(true, true, bandCount)
        for (i in 0 until bandCount) {
            val band = e.getBand(i)
            band.cutoffFrequency = cutoffs[i]
            band.gain = EqCurve.gainAt(centers[i], bands).toFloat()
            band.isEnabled = true
        }
        return e
    }

    private inline fun safely(block: () -> Unit) {
        try { block() } catch (e: Exception) { Log.w(TAG, "effect call failed", e) }
    }

    companion object { private const val TAG = "EqEngine" }
}
