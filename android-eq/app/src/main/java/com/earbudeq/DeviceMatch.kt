package com.earbudeq

/** Is the chosen pair of headphones among the connected audio outputs? Matches by address or by name. */
object DeviceMatch {
    data class Output(val address: String?, val name: String?)

    fun matches(chosenAddress: String?, chosenName: String?, outputs: List<Output>): Boolean {
        val addr = chosenAddress?.trim().orEmpty()
        val name = chosenName?.trim().orEmpty()
        if (addr.isEmpty() && name.isEmpty()) return false
        return outputs.any { o ->
            (addr.isNotEmpty() && o.address?.trim().equals(addr, ignoreCase = true)) ||
                (name.isNotEmpty() && o.name?.trim().equals(name, ignoreCase = true))
        }
    }
}
