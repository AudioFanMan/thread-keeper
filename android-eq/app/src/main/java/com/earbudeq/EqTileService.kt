package com.earbudeq

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

class EqTileService : TileService() {
    override fun onStartListening() = render()

    override fun onClick() {
        val prefs = Prefs(this)
        val ok = EqState.applyEnabled(this, !prefs.enabled)
        if (!ok) openApp()
        render()
    }

    private fun render() {
        val tile = qsTile ?: return
        val prefs = Prefs(this)
        tile.state = if (prefs.enabled) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
        tile.label = "Earbud EQ"
        tile.subtitle = when {
            !prefs.enabled -> "Off"
            prefs.active -> "Active"
            else -> "Waiting"
        }
        tile.updateTile()
    }

    @SuppressLint("StartActivityAndCollapseDeprecated")
    private fun openApp() {
        val i = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (Build.VERSION.SDK_INT >= 34) {
            startActivityAndCollapse(PendingIntent.getActivity(this, 0, i, PendingIntent.FLAG_IMMUTABLE))
        } else {
            @Suppress("DEPRECATION")
            startActivityAndCollapse(i)
        }
    }
}
