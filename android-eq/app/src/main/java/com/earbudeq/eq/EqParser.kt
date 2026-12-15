package com.earbudeq.eq

data class ParseResult(val bands: List<EqBand>, val errors: List<String>)

/**
 * Reads lines like `16k -2`, `3.5k -4 narrow`, `6000 -3 0.5`.
 * Cuts only: gains must be zero or negative and are limited to -12 dB.
 */
object EqParser {
    const val MAX_CUT_DB = -12.0
    private val LINE = Regex("""^(\d*\.?\d+)\s*(k)?(?:\s+|\s*(?=[+-]))([+-]?\d*\.?\d+)(?:\s+(\S+))?$""")

    fun parse(text: String, defaultWidthOct: Double): ParseResult {
        val bands = mutableListOf<EqBand>()
        val errors = mutableListOf<String>()
        text.lines().forEachIndexed { i, raw ->
            val line = raw.substringBefore('#').trim()
            if (line.isEmpty()) return@forEachIndexed
            val problem = parseLine(line, defaultWidthOct, bands)
            if (problem != null) errors += "Line ${i + 1} (\"$line\"): $problem"
        }
        return ParseResult(bands, errors)
    }

    /** Adds a band to [out] or returns why the line was rejected. */
    private fun parseLine(line: String, defaultWidth: Double, out: MutableList<EqBand>): String? {
        val norm = line.lowercase()
            .replace(',', '.')
            .replace("khz", "k")
            .replace("hz", "")
            .replace("db", "")
            .replace(Regex("\\s+"), " ")
            .trim()
        val m = LINE.matchEntire(norm) ?: return "expected something like 16k -2"
        val (num, k, gainText, widthText) = m.destructured
        val freq = num.toDouble() * if (k.isNotEmpty()) 1000.0 else 1.0
        if (freq < 20.0 || freq > 20000.0) return "frequency must be between 20 and 20k"
        val gain = gainText.toDouble()
        if (gain > 0.0) return "only cuts are allowed; write the gain with a minus sign, like -2"
        val width = if (widthText.isEmpty()) defaultWidth else when (widthText) {
            "narrow" -> Widths.NARROW
            "medium" -> Widths.MEDIUM
            "wide" -> Widths.WIDE
            else -> widthText.toDoubleOrNull()
                ?: return "width must be narrow, medium, wide or a number of octaves"
        }
        out += EqBand(freq, maxOf(gain, MAX_CUT_DB), width.coerceIn(Widths.MIN, Widths.MAX))
        return null
    }
}
