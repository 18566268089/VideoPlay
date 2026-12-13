package com.videoplay.app

import android.app.PendingIntent
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaConstants

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
class PlaybackService : MediaSessionService() {
    private var session: MediaSession? = null
    private val handler = Handler(Looper.getMainLooper())
    private val sleep = Runnable {
        session?.player?.pause()
        getSharedPreferences("playback", MODE_PRIVATE).edit().putLong("sleepUntil", 0).apply()
    }
    private val checkpoint = object : Runnable {
        override fun run() {
            val deadline = getSharedPreferences("playback", MODE_PRIVATE).getLong("sleepUntil", 0)
            if (deadline > 0 && System.currentTimeMillis() >= deadline) sleep.run()
            savePosition(); saveQueue()
            handler.postDelayed(this, 2000)
        }
    }
    override fun onCreate() {
        super.onCreate()
        configureMediaNotification()
        val player = ExoPlayer.Builder(this).build().apply {
            setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
            setHandleAudioBecomingNoisy(true)
            setWakeMode(C.WAKE_MODE_LOCAL)
            addListener(object : Player.Listener {
                override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
                    val id = oldPosition.mediaItem?.mediaId ?: return
                    if (id != newPosition.mediaItem?.mediaId || reason == Player.DISCONTINUITY_REASON_AUTO_TRANSITION) {
                        val position = if (reason == Player.DISCONTINUITY_REASON_AUTO_TRANSITION) 0 else oldPosition.positionMs.coerceAtLeast(0)
                        getSharedPreferences("positions", MODE_PRIVATE).edit().putLong(id, position).apply()
                    }
                }
                override fun onIsPlayingChanged(isPlaying: Boolean) { savePosition() }
                override fun onPlaybackStateChanged(state: Int) {
                    if (state == Player.STATE_ENDED) currentMediaItem?.mediaId?.let { getSharedPreferences("positions", MODE_PRIVATE).edit().putLong(it, 0).apply() }
                }
                override fun onPlayerError(error: PlaybackException) {
                    // Retain the queue and expose the error to the foreground controller.
                    savePosition()
                }
            })
        }
        val launchIntent = Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val launch = PendingIntent.getActivity(this, 0, launchIntent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        // Android 13+ renders its media card from the session. Keep skip slots stable
        // when the current queue has no previous/next item; availability stays with Player.
        val extras = Bundle().apply {
            putBoolean(MediaConstants.EXTRAS_KEY_SLOT_RESERVATION_SEEK_TO_PREV, true)
            putBoolean(MediaConstants.EXTRAS_KEY_SLOT_RESERVATION_SEEK_TO_NEXT, true)
        }
        session = MediaSession.Builder(this, player).setSessionActivity(launch).setSessionExtras(extras).setCallback(object : MediaSession.Callback {
            override fun onConnect(session: MediaSession, controller: MediaSession.ControllerInfo): MediaSession.ConnectionResult {
                return if (controller.packageName == packageName || controller.isTrusted) super.onConnect(session, controller)
                else MediaSession.ConnectionResult.reject()
            }
        }).build()
        restoreQueue(player)
        val deadline = getSharedPreferences("playback", MODE_PRIVATE).getLong("sleepUntil", 0)
        if (deadline > 0) handler.postDelayed(sleep, (deadline - System.currentTimeMillis()).coerceAtLeast(0))
        handler.post(checkpoint)
    }
    private fun configureMediaNotification() {
        val channelId = "videoplay_playback"
        val channel = NotificationChannel(channelId, getString(R.string.playback_channel_name), NotificationManager.IMPORTANCE_LOW).apply {
            description = getString(R.string.playback_channel_description)
            setShowBadge(false)
            setSound(null, null)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        val provider = DefaultMediaNotificationProvider.Builder(this)
            .setChannelId(channelId)
            .setChannelName(R.string.playback_channel_name)
            .setNotificationId(1001)
            .build().apply { setSmallIcon(R.drawable.ic_media_notification) }
        // MediaSessionService owns updates and foreground-service lifetime. Do not
        // post a second notification or create a second player for the mini controls.
        setMediaNotificationProvider(provider)
    }
    private var lastSnapshot = ""
    private fun saveQueue() {
        val p = session?.player ?: return
        val items = JSONArray()
        for (i in 0 until p.mediaItemCount) {
            val item = p.getMediaItemAt(i)
            val uri = item.localConfiguration?.uri ?: continue
            val subtitles = JSONArray()
            item.localConfiguration?.subtitleConfigurations?.forEach { sub ->
                subtitles.put(JSONObject().put("uri", sub.uri.toString()).put("mime", sub.mimeType).put("language", sub.language).put("flags", sub.selectionFlags))
            }
            items.put(JSONObject().put("id", item.mediaId).put("uri", uri.toString()).put("name", item.mediaMetadata.title?.toString().orEmpty()).put("subtitles", subtitles))
        }
        val snapshot = JSONObject().put("items", items).put("index", p.currentMediaItemIndex.coerceAtLeast(0))
            .put("speed", p.playbackParameters.speed.toDouble()).put("repeat", p.repeatMode).put("volume", p.volume.toDouble()).toString()
        if (snapshot != lastSnapshot) {
            getSharedPreferences("playback", MODE_PRIVATE).edit().putString("queue", snapshot).apply()
            lastSnapshot = snapshot
        }
    }
    private fun restoreQueue(p: Player) {
        val prefs = getSharedPreferences("playback", MODE_PRIVATE)
        val stored = prefs.getString("queue", null) ?: return
        try {
            val snapshot = JSONObject(stored)
            val items = snapshot.getJSONArray("items")
            val media = (0 until items.length()).map { i ->
                val item = items.getJSONObject(i)
                val uri = Uri.parse(item.getString("uri"))
                require(uri.scheme == "content")
                val subs = item.optJSONArray("subtitles") ?: JSONArray()
                val subtitles = (0 until subs.length()).map { subIndex ->
                    val sub = subs.getJSONObject(subIndex)
                    val subUri = Uri.parse(sub.getString("uri"))
                    require(subUri.scheme == "content")
                    MediaItem.SubtitleConfiguration.Builder(subUri).setMimeType(sub.optString("mime", "application/x-subrip"))
                        .setLanguage(sub.optString("language", "zh")).setSelectionFlags(sub.optInt("flags", C.SELECTION_FLAG_DEFAULT)).build()
                }
                MediaItem.Builder().setMediaId(item.getString("id")).setUri(uri).setSubtitleConfigurations(subtitles)
                    .setMediaMetadata(PlaybackMetadata.create(this, item.getString("name"))).build()
            }
            if (media.isEmpty()) return
            val index = snapshot.optInt("index", 0).coerceIn(0, media.lastIndex)
            val position = getSharedPreferences("positions", MODE_PRIVATE).getLong(media[index].mediaId, 0).coerceAtLeast(0)
            p.setMediaItems(media, index, position)
            p.setPlaybackSpeed(snapshot.optDouble("speed", 1.0).toFloat().coerceIn(.5f, 3f))
            p.volume = snapshot.optDouble("volume", 1.0).toFloat().coerceIn(0f, 1f)
            p.repeatMode = snapshot.optInt("repeat", Player.REPEAT_MODE_OFF).coerceIn(Player.REPEAT_MODE_OFF, Player.REPEAT_MODE_ALL)
            p.trackSelectionParameters = p.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, prefs.getBoolean("audioOnly", false)).build()
            p.playWhenReady = false
            p.prepare()
        } catch (_: Exception) { prefs.edit().remove("queue").apply() }
    }
    private fun savePosition() {
        val p = session?.player ?: return
        val id = p.currentMediaItem?.mediaId ?: return
        if (p.playbackState != Player.STATE_IDLE) getSharedPreferences("positions", MODE_PRIVATE).edit().putLong(id, if (p.playbackState == Player.STATE_ENDED) 0 else p.currentPosition).apply()
    }
    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "sleep") {
            handler.removeCallbacks(sleep)
            val minutes = intent.getIntExtra("minutes", 0).coerceIn(0, 180)
            getSharedPreferences("playback", MODE_PRIVATE).edit().putLong("sleepUntil", if (minutes > 0) System.currentTimeMillis() + minutes * 60000L else 0).apply()
            if (minutes > 0) handler.postDelayed(sleep, minutes * 60000L)
        }
        return super.onStartCommand(intent, flags, startId)
    }
    override fun onDestroy() {
        savePosition(); saveQueue(); handler.removeCallbacksAndMessages(null)
        session?.run { player.release(); release() }; session = null
        super.onDestroy()
    }
}
