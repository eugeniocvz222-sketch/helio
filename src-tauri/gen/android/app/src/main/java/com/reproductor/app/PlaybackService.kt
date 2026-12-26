package com.reproductor.app

import android.app.PendingIntent
import android.content.Intent
import android.os.Handler
import android.os.Looper
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService

class PlaybackService : MediaSessionService() {
    private var mediaSession: MediaSession? = null
    private var player: ExoPlayer? = null
    private val handler = Handler(Looper.getMainLooper())
    private var sleepRunnable: Runnable? = null

    companion object {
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

        fun setSleepTimer(mode: String, minutes: Int) {
            val svc = instance
            if (svc != null) {
                svc.applySleepTimer(mode, minutes)
            } else {
                sleepMode = if (mode == "end_of_track") "end_of_track" else "off"
                sleepEndsAt = null
                onSleepChanged?.invoke()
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
                if (
                    sleepMode == "end_of_track" &&
                    reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO
                ) {
                    exo.pause()
                    clearSleepTimer()
                }
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                if (sleepMode == "end_of_track" && playbackState == Player.STATE_ENDED) {
                    exo.pause()
                    clearSleepTimer()
                }
            }
        })

        player = exo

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

    private fun clearSleepTimer() {
        sleepRunnable?.let { handler.removeCallbacks(it) }
        sleepRunnable = null
        sleepMode = "off"
        sleepEndsAt = null
        onSleepChanged?.invoke()
    }

    private fun applySleepTimer(mode: String, minutes: Int) {
        handler.post {
            sleepRunnable?.let { handler.removeCallbacks(it) }
            sleepRunnable = null

            when (mode) {
                "timed" -> {
                    val safeMins = minutes.coerceAtLeast(1)
                    val delayMs = safeMins.toLong() * 60_000L
                    sleepMode = "timed"
                    sleepEndsAt = System.currentTimeMillis() + delayMs
                    val task = Runnable {
                        player?.pause()
                        clearSleepTimer()
                    }
                    sleepRunnable = task
                    handler.postDelayed(task, delayMs)
                }
                "end_of_track" -> {
                    sleepMode = "end_of_track"
                    sleepEndsAt = null
                }
                else -> {
                    sleepMode = "off"
                    sleepEndsAt = null
                }
            }
            onSleepChanged?.invoke()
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
        sleepRunnable?.let { handler.removeCallbacks(it) }
        sleepRunnable = null
        mediaSession?.run {
            player.release()
            release()
        }
        mediaSession = null
        player = null
        if (instance === this) instance = null
        super.onDestroy()
    }
}
