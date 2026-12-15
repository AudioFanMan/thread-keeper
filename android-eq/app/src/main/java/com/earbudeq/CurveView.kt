package com.earbudeq

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.view.View
import com.earbudeq.eq.EqBand
import com.earbudeq.eq.EqCurve
import kotlin.math.log10
import kotlin.math.pow

/** Preview of the combined cut: 20 Hz–20 kHz across, 0 to -15 dB down. */
class CurveView(ctx: Context) : View(ctx) {
    var bands: List<EqBand> = emptyList()
        set(v) { field = v; invalidate() }

    private val density = resources.displayMetrics.density
    private val grid = Paint().apply { color = Color.argb(60, 128, 128, 128); strokeWidth = density }
    private val label = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.GRAY; textSize = 11 * density }
    private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.rgb(0, 150, 136); strokeWidth = 2.5f * density; style = Paint.Style.STROKE
    }
    private val minDb = -15.0

    override fun onMeasure(w: Int, h: Int) {
        setMeasuredDimension(MeasureSpec.getSize(w), (180 * density).toInt())
    }

    private fun x(f: Double) = (log10(f / 20.0) / 3.0 * width).toFloat()
    private fun y(db: Double) = (db / minDb * (height - 16 * density)).toFloat()

    override fun onDraw(c: Canvas) {
        for ((f, t) in listOf(100.0 to "100", 1000.0 to "1k", 10000.0 to "10k")) {
            c.drawLine(x(f), 0f, x(f), height.toFloat(), grid)
            c.drawText(t, x(f) + 3 * density, height - 3 * density, label)
        }
        for (db in listOf(0.0, -5.0, -10.0, -15.0)) {
            c.drawLine(0f, y(db), width.toFloat(), y(db), grid)
            c.drawText("${db.toInt()} dB", 3 * density, y(db) + 12 * density, label)
        }
        val p = Path()
        val steps = 300
        for (i in 0..steps) {
            val f = 20.0 * 1000.0.pow(i / steps.toDouble())
            val db = EqCurve.gainAt(f, bands).coerceAtLeast(minDb)
            if (i == 0) p.moveTo(x(f), y(db)) else p.lineTo(x(f), y(db))
        }
        c.drawPath(p, line)
    }
}
