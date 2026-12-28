package com.reproductor.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.net.Uri
import android.os.Build
import android.util.Log
import android.widget.RemoteViews
import java.util.concurrent.Executors

class HelioWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        render(context.applicationContext, appWidgetManager, appWidgetIds, lastState)
    }

    private class WidgetState(
        val title: String?,
        val artist: String?,
        val album: String?,
        val isPlaying: Boolean,
        val artworkUri: Uri?,
        val artworkData: ByteArray?
    )

    companion object {
        private const val TAG = "HelioWidget"
        private const val ARTWORK_MAX_PX = 192
        private const val ARTWORK_RADIUS_PX = 20f

        private val executor = Executors.newSingleThreadExecutor()

        @Volatile
        private var lastState = WidgetState(null, null, null, false, null, null)

        /**
         * Refresca todos los widgets. Las carátulas de Helio viajan incrustadas en los metadatos,
         * por eso se acepta [artworkData] además de [artworkUri].
         */
        fun updateAll(
            context: Context,
            title: String?,
            artist: String?,
            album: String?,
            isPlaying: Boolean,
            artworkUri: Uri?,
            artworkData: ByteArray? = null
        ) {
            val state = WidgetState(title, artist, album, isPlaying, artworkUri, artworkData)
            lastState = state
            val appContext = context.applicationContext
            executor.execute {
                // Si ya llegó un estado más nuevo, su propia tarea lo pintará.
                if (state !== lastState) return@execute
                try {
                    val manager = AppWidgetManager.getInstance(appContext) ?: return@execute
                    val ids = manager.getAppWidgetIds(
                        ComponentName(appContext, HelioWidgetProvider::class.java)
                    )
                    render(appContext, manager, ids, state)
                } catch (e: Exception) {
                    Log.w(TAG, "No se pudo actualizar el widget", e)
                }
            }
        }

        private fun render(
            context: Context,
            manager: AppWidgetManager,
            ids: IntArray,
            state: WidgetState
        ) {
            if (ids.isEmpty()) return
            manager.updateAppWidget(ids, buildViews(context, state))
        }

        private fun buildViews(context: Context, state: WidgetState): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.widget_helio)
            val openApp = openAppIntent(context)
            val hasTrack = state.title != null

            views.setTextViewText(
                R.id.widget_title,
                state.title?.takeIf { it.isNotBlank() } ?: context.getString(R.string.app_name)
            )
            val subtitle = if (hasTrack) {
                state.artist?.takeIf { it.isNotBlank() } ?: state.album.orEmpty()
            } else {
                context.getString(R.string.widget_idle)
            }
            views.setTextViewText(R.id.widget_artist, subtitle)

            val artwork = loadArtwork(context, state)
            if (artwork != null) {
                views.setImageViewBitmap(R.id.widget_artwork, artwork)
            } else {
                views.setImageViewResource(R.id.widget_artwork, R.mipmap.ic_launcher)
            }

            views.setImageViewResource(
                R.id.widget_toggle,
                if (state.isPlaying) R.drawable.ic_widget_pause else R.drawable.ic_widget_play
            )
            views.setContentDescription(
                R.id.widget_toggle,
                context.getString(if (state.isPlaying) R.string.widget_pause else R.string.widget_play)
            )

            views.setOnClickPendingIntent(R.id.widget_root, openApp)
            // Sin cola no hay nada que controlar: los botones abren la app.
            views.setOnClickPendingIntent(
                R.id.widget_prev,
                if (hasTrack) serviceIntent(context, PlaybackService.ACTION_WIDGET_PREV) else openApp
            )
            views.setOnClickPendingIntent(
                R.id.widget_toggle,
                if (hasTrack) serviceIntent(context, PlaybackService.ACTION_WIDGET_TOGGLE) else openApp
            )
            views.setOnClickPendingIntent(
                R.id.widget_next,
                if (hasTrack) serviceIntent(context, PlaybackService.ACTION_WIDGET_NEXT) else openApp
            )
            return views
        }

        private fun openAppIntent(context: Context): PendingIntent {
            val intent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            return PendingIntent.getActivity(
                context,
                1,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        private fun serviceIntent(context: Context, action: String): PendingIntent {
            val intent = Intent(context, PlaybackService::class.java).setAction(action)
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                PendingIntent.getForegroundService(context, 0, intent, flags)
            } else {
                PendingIntent.getService(context, 0, intent, flags)
            }
        }

        private fun loadArtwork(context: Context, state: WidgetState): Bitmap? {
            return try {
                val bytes = state.artworkData
                    ?: state.artworkUri?.let { uri ->
                        context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    }
                    ?: return null
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                val shortSide = minOf(bounds.outWidth, bounds.outHeight)
                if (shortSide <= 0) return null
                var sample = 1
                while (shortSide / (sample * 2) >= ARTWORK_MAX_PX) sample *= 2
                val opts = BitmapFactory.Options().apply { inSampleSize = sample }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)?.let { roundedSquare(it) }
            } catch (e: Exception) {
                Log.w(TAG, "No se pudo leer la carátula", e)
                null
            }
        }

        /** Recorta al centro, limita a [ARTWORK_MAX_PX] y redondea las esquinas. */
        private fun roundedSquare(source: Bitmap): Bitmap {
            val shortSide = minOf(source.width, source.height)
            val size = shortSide.coerceAtMost(ARTWORK_MAX_PX)
            val scale = size.toFloat() / shortSide
            val matrix = Matrix().apply {
                setScale(scale, scale)
                postTranslate(
                    (size - source.width * scale) / 2f,
                    (size - source.height * scale) / 2f
                )
            }
            val shader = BitmapShader(source, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply {
                setLocalMatrix(matrix)
            }
            val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
                this.shader = shader
            }
            val output = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
            val radius = ARTWORK_RADIUS_PX * size / ARTWORK_MAX_PX
            Canvas(output).drawRoundRect(
                RectF(0f, 0f, size.toFloat(), size.toFloat()),
                radius,
                radius,
                paint
            )
            source.recycle()
            return output
        }
    }
}
