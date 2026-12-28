package com.reproductor.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.audiofx.BassBoost
import android.media.audiofx.Equalizer
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.annotation.OptIn
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import kotlin.math.abs
import kotlin.math.ln

@OptIn(UnstableApi::class)
class PlaybackService : MediaSessionService() {
    private var mediaSession: MediaSession? = null
    private var player: ExoPlayer? = null
    private val handler = Handler(Looper.getMainLooper())

    private var sleepRunnable: Runnable? = null
    private var lastAlbum: String? = null

    private var equalizer: Equalizer? = null
    private var bassBoost: BassBoost? = null

    // Volumen final = baseVolume * crossfadeFactor * sleepFactor
    private var crossfadeFactor = 1f
    private var sleepFactor = 1f
    private var crossfadeRunnable: Runnable? = null

    private var audioManager: AudioManager? = null
    private var deviceCallback: AudioDeviceCallback? = null

    companion object {
        const val ACTION_WIDGET_TOGGLE = "com.reproductor.app.ACTION_WIDGET_TOGGLE"
        const val ACTION_WIDGET_NEXT = "com.reproductor.app.ACTION_WIDGET_NEXT"
        const val ACTION_WIDGET_PREV = "com.reproductor.app.ACTION_WIDGET_PREV"

        private const val TAG = "HelioPlayback"
        private const val SLEEP_FADE_MS = 20_000L
        private const val SLEEP_TICK_MS = 1_000L
        private const val CROSSFADE_STEP_MS = 40L

        private val EQ_FREQUENCIES_HZ =
            intArrayOf(32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000)

        @Volatile
        var sleepMode: String = "off"
            private set

        @Volatile
        var sleepEndsAt: Long? = null
            private set

        @Volatile
        var onSleepChanged: (() -> Unit)? = null

        @Volatile
        private var instance: PlaybackService? = null

        // Ajustes deseados: viven aquí para aplicarse aunque el servicio arranque después.
        @Volatile
        private var eqEnabled: Boolean = false

        @Volatile
        private var eqBandsDb: FloatArray = FloatArray(EQ_FREQUENCIES_HZ.size)

        @Volatile
        private var bassBoostStrength: Int = 0

        @Volatile
        private var playbackSpeed: Float = 1f

        @Volatile
        private var playbackPitch: Float = 1f

        @Volatile
        private var baseVolume: Float = 1f

        @Volatile
        private var crossfadeSeconds: Int = 0

        @Volatile
        private var autoResumeBluetooth: Boolean = false

        fun setSleepTimer(mode: String, minutes: Int) {
            val svc = instance
            if (svc != null) {
                svc.applySleepTimer(mode, minutes)
            } else {
                sleepMode = if (mode == "end_of_track" || mode == "end_of_album") mode else "off"
                sleepEndsAt = null
                onSleepChanged?.invoke()
            }
        }

        fun setEqualizer(enabled: Boolean, bandsDb: FloatArray, bassBoost: Int) {
            eqEnabled = enabled
            eqBandsDb = FloatArray(EQ_FREQUENCIES_HZ.size) { i ->
                bandsDb.getOrElse(i) { 0f }.coerceIn(-12f, 12f)
            }
            bassBoostStrength = bassBoost.coerceIn(0, 1000)
            instance?.let { svc -> svc.handler.post { svc.applyAudioEffects() } }
        }

        fun setPlaybackParams(speed: Float, pitch: Float) {
            playbackSpeed = speed.coerceIn(0.5f, 2.0f)
            playbackPitch = pitch.coerceIn(0.5f, 2.0f)
            instance?.let { svc -> svc.handler.post { svc.applyPlaybackParams() } }
        }

        fun setAudioOptions(replayGainLinear: Float, crossfadeSecs: Int, autoResumeBt: Boolean) {
            // El volumen de ExoPlayer no puede amplificar por encima de 1.0
            baseVolume = replayGainLinear.coerceIn(0.2f, 2.0f).coerceAtMost(1.0f)
            crossfadeSeconds = crossfadeSecs.coerceAtLeast(0)
            autoResumeBluetooth = autoResumeBt
            instance?.let { svc ->
                svc.handler.post {
                    if (crossfadeSeconds == 0) svc.cancelCrossfade()
                    svc.applyVolume()
                }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        instance = this

        val audioAttrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        val exo = ExoPlayer.Builder(this)
            .setAudioAttributes(audioAttrs, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_LOCAL)
            .build()

        exo.addListener(object : Player.Listener {
            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                handleTransition(exo, mediaItem, reason)
                syncWidget()
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                syncWidget()
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                if (
                    playbackState == Player.STATE_ENDED &&
                    (sleepMode == "end_of_track" || sleepMode == "end_of_album")
                ) {
                    exo.pause()
                    clearSleepTimer()
                }
            }

            override fun onAudioSessionIdChanged(audioSessionId: Int) {
                attachAudioEffects(audioSessionId)
            }
        })

        player = exo
        applyPlaybackParams()
        applyVolume()
        if (exo.audioSessionId > 0) attachAudioEffects(exo.audioSessionId)
        registerBluetoothCallback()

        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val sessionActivity = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        mediaSession = MediaSession.Builder(this, exo)
            .setSessionActivity(sessionActivity)
            .build()
    }

    private fun handleTransition(exo: ExoPlayer, mediaItem: MediaItem?, reason: Int) {
        val previousAlbum = lastAlbum
        val newAlbum = mediaItem?.mediaMetadata?.albumTitle?.toString()
        lastAlbum = newAlbum
        cancelCrossfade()

        if (reason != Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) return

        val shouldSleep = when (sleepMode) {
            "end_of_track" -> true
            // El índice 0 tras un avance automático es la cola repitiéndose: el álbum también acabó.
            "end_of_album" -> !previousAlbum.isNullOrBlank() &&
                (newAlbum != previousAlbum || exo.currentMediaItemIndex == 0)
            else -> false
        }
        if (shouldSleep) {
            exo.pause()
            clearSleepTimer()
        } else if (crossfadeSeconds > 0) {
            startCrossfade()
        }
    }

    // ---- Volumen: ReplayGain, crossfade y temporizador ----

    private fun applyVolume() {
        player?.volume = (baseVolume * crossfadeFactor * sleepFactor).coerceIn(0f, 1f)
    }

    private fun cancelCrossfade() {
        crossfadeRunnable?.let { handler.removeCallbacks(it) }
        crossfadeRunnable = null
        if (crossfadeFactor != 1f) {
            crossfadeFactor = 1f
            applyVolume()
        }
    }

    private fun startCrossfade() {
        val durationMs = (crossfadeSeconds * 400L).coerceAtMost(2_000L)
        val startedAt = SystemClock.uptimeMillis()
        val task = object : Runnable {
            override fun run() {
                val elapsed = SystemClock.uptimeMillis() - startedAt
                crossfadeFactor = (elapsed.toFloat() / durationMs).coerceIn(0f, 1f)
                applyVolume()
                if (elapsed < durationMs) {
                    handler.postDelayed(this, CROSSFADE_STEP_MS)
                } else {
                    crossfadeRunnable = null
                }
            }
        }
        crossfadeRunnable = task
        task.run()
    }

    private fun applyPlaybackParams() {
        player?.playbackParameters = PlaybackParameters(playbackSpeed, playbackPitch)
    }

    // ---- Ecualizador y refuerzo de graves ----

    private fun attachAudioEffects(audioSessionId: Int) {
        releaseAudioEffects()
        if (audioSessionId <= 0) return
        try {
            equalizer = Equalizer(0, audioSessionId)
        } catch (e: Exception) {
            Log.w(TAG, "Ecualizador no disponible", e)
        }
        try {
            bassBoost = BassBoost(0, audioSessionId)
        } catch (e: Exception) {
            Log.w(TAG, "BassBoost no disponible", e)
        }
        applyAudioEffects()
    }

    private fun applyAudioEffects() {
        equalizer?.let { eq ->
            try {
                if (eqEnabled) applyEqBands(eq)
                eq.setEnabled(eqEnabled)
            } catch (e: Exception) {
                Log.w(TAG, "No se pudo aplicar el ecualizador", e)
            }
        }
        bassBoost?.let { bb ->
            try {
                val active = eqEnabled && bassBoostStrength > 0
                if (active) bb.setStrength(bassBoostStrength.toShort())
                bb.setEnabled(active)
            } catch (e: Exception) {
                Log.w(TAG, "No se pudo aplicar BassBoost", e)
            }
        }
    }

    /**
     * Reparte las 10 bandas estándar entre las del dispositivo (normalmente 5). La cercanía se
     * mide en octavas (escala logarítmica); si varias caen en la misma banda, se promedian.
     */
    private fun applyEqBands(eq: Equalizer) {
        val bandCount = eq.numberOfBands.toInt()
        if (bandCount <= 0) return
        val gains = eqBandsDb
        val range = eq.bandLevelRange
        val minLevel = range[0].toInt()
        val maxLevel = range[1].toInt()
        val centersHz = IntArray(bandCount) { band ->
            (eq.getCenterFreq(band.toShort()) / 1000).coerceAtLeast(1)
        }

        val sums = FloatArray(bandCount)
        val counts = IntArray(bandCount)
        EQ_FREQUENCIES_HZ.forEachIndexed { i, freq ->
            val band = closestIndex(centersHz, freq)
            sums[band] += gains[i]
            counts[band]++
        }

        for (band in 0 until bandCount) {
            val db = if (counts[band] > 0) {
                sums[band] / counts[band]
            } else {
                gains[closestIndex(EQ_FREQUENCIES_HZ, centersHz[band])]
            }
            val millibels = (db * 100f).toInt().coerceIn(minLevel, maxLevel)
            eq.setBandLevel(band.toShort(), millibels.toShort())
        }
    }

    private fun closestIndex(frequencies: IntArray, target: Int): Int {
        var best = 0
        var bestDistance = Double.MAX_VALUE
        frequencies.forEachIndexed { i, freq ->
            val distance = abs(ln(freq.toDouble() / target))
            if (distance < bestDistance) {
                bestDistance = distance
                best = i
            }
        }
        return best
    }

    private fun releaseAudioEffects() {
        try {
            equalizer?.release()
        } catch (_: Exception) {
            // ignore if the effect is already gone
        }
        try {
            bassBoost?.release()
        } catch (_: Exception) {
            // ignore if the effect is already gone
        }
        equalizer = null
        bassBoost = null
    }

    // ---- Reanudar al conectar Bluetooth ----

    private fun registerBluetoothCallback() {
        val manager = getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        val callback = object : AudioDeviceCallback() {
            private var receivedInitialList = false

            override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) {
                // Android avisa primero de los dispositivos ya conectados; no son conexiones nuevas.
                if (!receivedInitialList) {
                    receivedInitialList = true
                    return
                }
                if (addedDevices.any { it.isSink && isBluetoothOutput(it.type) }) {
                    resumeForBluetooth()
                }
            }
        }
        manager.registerAudioDeviceCallback(callback, handler)
        audioManager = manager
        deviceCallback = callback
    }

    private fun isBluetoothOutput(type: Int): Boolean {
        return type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP ||
            (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                type == AudioDeviceInfo.TYPE_BLE_HEADSET)
    }

    private fun resumeForBluetooth() {
        val exo = player ?: return
        if (!autoResumeBluetooth || exo.playWhenReady || exo.mediaItemCount == 0) return
        if (exo.playbackState == Player.STATE_ENDED) return
        try {
            if (exo.playbackState == Player.STATE_IDLE) exo.prepare()
            exo.play()
        } catch (e: Exception) {
            Log.w(TAG, "No se pudo reanudar por Bluetooth", e)
        }
    }

    // ---- Temporizador de apagado ----

    private fun cancelSleepCountdown() {
        sleepRunnable?.let { handler.removeCallbacks(it) }
        sleepRunnable = null
        sleepFactor = 1f
        applyVolume()
    }

    private fun clearSleepTimer() {
        cancelSleepCountdown()
        sleepMode = "off"
        sleepEndsAt = null
        onSleepChanged?.invoke()
    }

    private fun applySleepTimer(mode: String, minutes: Int) {
        handler.post {
            cancelSleepCountdown()

            when (mode) {
                "timed" -> {
                    val delayMs = minutes.coerceAtLeast(1).toLong() * 60_000L
                    sleepMode = "timed"
                    sleepEndsAt = System.currentTimeMillis() + delayMs
                    startSleepCountdown(delayMs)
                }
                "end_of_track" -> {
                    sleepMode = "end_of_track"
                    sleepEndsAt = null
                }
                "end_of_album" -> {
                    sleepMode = "end_of_album"
                    sleepEndsAt = null
                    lastAlbum = player?.currentMediaItem?.mediaMetadata?.albumTitle?.toString()
                }
                else -> {
                    sleepMode = "off"
                    sleepEndsAt = null
                }
            }
            onSleepChanged?.invoke()
        }
    }

    private fun startSleepCountdown(delayMs: Long) {
        val deadline = SystemClock.elapsedRealtime() + delayMs
        val task = object : Runnable {
            override fun run() {
                val remaining = deadline - SystemClock.elapsedRealtime()
                if (remaining <= 0L) {
                    player?.pause()
                    clearSleepTimer()
                    return
                }
                if (remaining < SLEEP_FADE_MS) {
                    sleepFactor = remaining.toFloat() / SLEEP_FADE_MS
                    applyVolume()
                }
                handler.postDelayed(this, remaining.coerceAtMost(SLEEP_TICK_MS))
            }
        }
        sleepRunnable = task
        handler.postDelayed(task, SLEEP_TICK_MS)
    }

    // ---- Widget de pantalla de inicio ----

    private fun syncWidget() {
        val exo = player ?: return
        val metadata = exo.currentMediaItem?.mediaMetadata
        HelioWidgetProvider.updateAll(
            this,
            metadata?.title?.toString(),
            metadata?.artist?.toString(),
            metadata?.albumTitle?.toString(),
            exo.isPlaying,
            metadata?.artworkUri,
            metadata?.artworkData
        )
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val result = super.onStartCommand(intent, flags, startId)
        val action = intent?.action
        if (
            action != ACTION_WIDGET_TOGGLE &&
            action != ACTION_WIDGET_NEXT &&
            action != ACTION_WIDGET_PREV
        ) {
            return result
        }

        val exo = player ?: return result
        // El widget usa startForegroundService: Android exige startForeground() en pocos segundos,
        // aunque la acción acabe pausando o la cola esté vacía.
        promoteForWidgetAction(exo)

        if (exo.mediaItemCount == 0) {
            syncWidget()
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            stopSelf(startId)
            return START_NOT_STICKY
        }

        when (action) {
            ACTION_WIDGET_TOGGLE -> widgetToggle(exo)
            ACTION_WIDGET_NEXT -> widgetNext(exo)
            ACTION_WIDGET_PREV -> widgetPrev(exo)
        }

        // Media3 sustituye el aviso provisional por el suyo.
        mediaSession?.let { session ->
            if (!isSessionAdded(session)) addSession(session)
            try {
                onUpdateNotification(session, exo.playWhenReady)
            } catch (e: Exception) {
                Log.w(TAG, "No se pudo actualizar la notificación", e)
            }
        }
        if (!exo.playWhenReady) {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_DETACH)
        }
        return result
    }

    private fun promoteForWidgetAction(exo: ExoPlayer) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val alreadyForeground = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            foregroundServiceType != 0
        } else {
            exo.isPlaying
        }
        if (alreadyForeground) return

        val channelId = DefaultMediaNotificationProvider.DEFAULT_CHANNEL_ID
        val manager = getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(channelId) == null) {
            manager.createNotificationChannel(
                NotificationChannel(
                    channelId,
                    getString(DefaultMediaNotificationProvider.DEFAULT_CHANNEL_NAME_RESOURCE_ID),
                    NotificationManager.IMPORTANCE_LOW
                )
            )
        }
        val notification = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(R.drawable.ic_widget_play)
            .setContentTitle(getString(R.string.app_name))
            .setSilent(true)
            .build()
        try {
            ServiceCompat.startForeground(
                this,
                DefaultMediaNotificationProvider.DEFAULT_NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            )
        } catch (e: Exception) {
            Log.w(TAG, "No se pudo pasar a primer plano", e)
        }
    }

    private fun widgetToggle(exo: ExoPlayer) {
        val state = exo.playbackState
        if (exo.playWhenReady && state != Player.STATE_ENDED && state != Player.STATE_IDLE) {
            exo.pause()
            return
        }
        if (state == Player.STATE_IDLE) exo.prepare()
        if (state == Player.STATE_ENDED) exo.seekToDefaultPosition()
        exo.play()
    }

    private fun widgetNext(exo: ExoPlayer) {
        if (exo.hasNextMediaItem()) {
            exo.seekToNextMediaItem()
        } else if (exo.repeatMode != Player.REPEAT_MODE_OFF) {
            exo.seekTo(0, 0L)
        }
    }

    private fun widgetPrev(exo: ExoPlayer) {
        if (exo.currentPosition > 3000L) {
            exo.seekTo(0L)
        } else if (exo.hasPreviousMediaItem()) {
            exo.seekToPreviousMediaItem()
        } else if (exo.repeatMode != Player.REPEAT_MODE_OFF) {
            exo.seekTo(exo.mediaItemCount - 1, 0L)
        } else {
            exo.seekTo(0L)
        }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? {
        return mediaSession
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val current = mediaSession?.player
        if (current == null || !current.playWhenReady || current.mediaItemCount == 0) {
            stopSelf()
        }
    }

    override fun onDestroy() {
        deviceCallback?.let { audioManager?.unregisterAudioDeviceCallback(it) }
        deviceCallback = null
        audioManager = null
        handler.removeCallbacksAndMessages(null)
        sleepRunnable = null
        crossfadeRunnable = null
        releaseAudioEffects()
        // La cuenta atrás muere con el servicio; no dejar un temporizador fantasma en la interfaz.
        if (sleepMode == "timed") {
            sleepMode = "off"
            sleepEndsAt = null
            onSleepChanged?.invoke()
        }
        player = null
        mediaSession?.run {
            player.release()
            release()
        }
        mediaSession = null
        if (instance === this) instance = null
        HelioWidgetProvider.updateAll(this, null, null, null, false, null)
        super.onDestroy()
    }
}
