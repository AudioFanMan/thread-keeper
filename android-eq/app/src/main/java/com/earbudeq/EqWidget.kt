package com.earbudeq

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews

/** 1x1 home-screen switch. Tapping it starts the service with TOGGLE (allowed after a widget tap). */
class EqWidget : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, mgr: AppWidgetManager, ids: IntArray) = update(ctx, mgr, ids)

    companion object {
        fun update(ctx: Context, mgr: AppWidgetManager, ids: IntArray) {
            val prefs = Prefs(ctx)
            val tap = PendingIntent.getForegroundService(
                ctx, 2, Intent(ctx, EqService::class.java).setAction(EqService.ACTION_TOGGLE),
                PendingIntent.FLAG_IMMUTABLE
            )
            val v = RemoteViews(ctx.packageName, R.layout.widget)
            val (state, bg) = when {
                !prefs.enabled -> "OFF" to R.drawable.widget_off
                prefs.active -> "ON" to R.drawable.widget_on
                else -> "ON\nwaiting" to R.drawable.widget_waiting
            }
            v.setTextViewText(R.id.widget_state, state)
            v.setInt(R.id.widget_root, "setBackgroundResource", bg)
            v.setOnClickPendingIntent(R.id.widget_root, tap)
            mgr.updateAppWidget(ids, v)
        }
    }
}
