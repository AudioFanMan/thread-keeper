package com.earbudeq

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.service.quicksettings.TileService

/** Switching on/off from anywhere, and keeping the tile and widget in step. */
object EqState {
    /** Start (or nudge) the service; it reads `enabled` and either runs or stops itself. */
    fun applyEnabled(ctx: Context, enabled: Boolean): Boolean {
        Prefs(ctx).enabled = enabled
        return try {
            ctx.startForegroundService(Intent(ctx, EqService::class.java).setAction(EqService.ACTION_REFRESH))
            true
        } catch (e: Exception) {
            false // e.g. background start not allowed or permission missing; caller opens the app
        }
    }

    fun refreshViews(ctx: Context) {
        TileService.requestListeningState(ctx, ComponentName(ctx, EqTileService::class.java))
        val mgr = AppWidgetManager.getInstance(ctx)
        val ids = mgr.getAppWidgetIds(ComponentName(ctx, EqWidget::class.java))
        if (ids.isNotEmpty()) EqWidget.update(ctx, mgr, ids)
        ctx.sendBroadcast(Intent(ACTION_CHANGED).setPackage(ctx.packageName))
    }

    const val ACTION_CHANGED = "com.earbudeq.CHANGED"
}
