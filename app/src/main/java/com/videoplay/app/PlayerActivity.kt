package com.videoplay.app

import android.app.AlertDialog
import android.content.res.ColorStateList
import android.view.ContextThemeWrapper
import android.provider.OpenableColumns
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import android.content.ComponentName
import android.app.PictureInPictureParams
import android.content.res.Configuration
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.WindowManager
import android.util.Rational
import android.widget.Button
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import androidx.media3.ui.TrackSelectionDialogBuilder
import com.google.common.util.concurrent.ListenableFuture

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
class PlayerActivity : ComponentActivity() {
    private lateinit var view: PlayerView
    private lateinit var future: ListenableFuture<MediaController>
    private var controller: MediaController? = null
    private val main = Handler(Looper.getMainLooper())
    private var resize = 0
    private var choosingSubtitle = false
    private lateinit var tools: LinearLayout
    private fun pipParams(): PictureInPictureParams {
        val size = controller?.videoSize
        val ratio = if (size != null && size.width > 0 && size.height > 0) size.width * size.pixelWidthHeightRatio / size.height else 16f / 9
        val safeRatio = ratio.coerceIn(.42f, 2.38f)
        return PictureInPictureParams.Builder().setAspectRatio(Rational((safeRatio * 1000).toInt(), 1000)).build()
    }
    private val subtitle = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        choosingSubtitle = false
        val p = controller
        if (uri != null && p != null) {
            try {
                contentResolver.takePersistableUriPermission(uri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
                var filename = uri.lastPathSegment.orEmpty()
                contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) filename = it.getString(0) }
                val mime = if (contentResolver.getType(uri) == "text/vtt" || filename.endsWith(".vtt", true)) MimeTypes.TEXT_VTT else MimeTypes.APPLICATION_SUBRIP
                val config = MediaItem.SubtitleConfiguration.Builder(uri).setMimeType(mime).setLanguage("zh").setSelectionFlags(C.SELECTION_FLAG_DEFAULT).build()
                val item = p.currentMediaItem ?: return@registerForActivityResult
                val index = p.currentMediaItemIndex; val position = p.currentPosition
                p.replaceMediaItem(index, item.buildUpon().setSubtitleConfigurations(listOf(config)).build())
                p.seekTo(index, position)
                p.trackSelectionParameters = p.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false).build()
            } catch (e: Exception) { Toast.makeText(this, "字幕加载失败：${e.message}", Toast.LENGTH_LONG).show() }
        }
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        val theme = ThemePalette.resolve(getSharedPreferences("appearance", MODE_PRIVATE).getString("theme", "terracotta") ?: "terracotta")
        val dialogContext = ContextThemeWrapper(this, if (theme.dark) android.R.style.Theme_Material_Dialog_Alert else android.R.style.Theme_Material_Light_Dialog_Alert)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundColor(Color.BLACK) }
        view = PlayerView(this).apply { setShowNextButton(true); setShowPreviousButton(true); setShowSubtitleButton(true); setShowFastForwardButton(true); setShowRewindButton(true) }
        root.addView(view, LinearLayout.LayoutParams(-1, 0, 1f))
        tools = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setBackgroundColor(theme.surface) }
        fun button(text: String, action: () -> Unit) { tools.addView(Button(this).apply { this.text = text; textSize = 11f; setTextColor(theme.text); backgroundTintList = ColorStateList.valueOf(theme.surface); setPadding(0, 0, 0, 0); setOnClickListener { action() } }, LinearLayout.LayoutParams((88 * resources.displayMetrics.density).toInt(), -2)) }
        button("‹ 返回") { finish() }
        button("音轨") { controller?.let { TrackSelectionDialogBuilder(dialogContext, "选择音轨", it, C.TRACK_TYPE_AUDIO).build().show() } }
        button("倍速") {
            val speeds = floatArrayOf(.5f, .75f, 1f, 1.25f, 1.5f, 2f, 3f)
            val currentSpeed = controller?.playbackParameters?.speed ?: 1f
            val selected = speeds.indexOfFirst { it == currentSpeed }
            AlertDialog.Builder(dialogContext).setTitle("播放倍速").setSingleChoiceItems(speeds.map { "${it}×" }.toTypedArray(), selected) { d, i ->
                controller?.setPlaybackSpeed(speeds[i]); d.dismiss()
            }.setNegativeButton("取消", null).show()
        }
        button("外挂字幕") { choosingSubtitle = true; subtitle.launch(arrayOf("*/*")) }
        button("画幅") { resize = (resize + 1) % 3; view.resizeMode = intArrayOf(AspectRatioFrameLayout.RESIZE_MODE_FIT, AspectRatioFrameLayout.RESIZE_MODE_ZOOM, AspectRatioFrameLayout.RESIZE_MODE_FILL)[resize] }
        button("横/竖屏") { requestedOrientation = if (resources.configuration.orientation == android.content.res.Configuration.ORIENTATION_LANDSCAPE) ActivityInfo.SCREEN_ORIENTATION_PORTRAIT else ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE }
        button("听音频") {
            controller?.let { it.trackSelectionParameters = it.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, true).build() }
            getSharedPreferences("playback", MODE_PRIVATE).edit().putBoolean("audioOnly", true).apply()
            finish()
        }
        button("小窗") {
            try { enterPictureInPictureMode(pipParams()) }
            catch (e: Exception) { Toast.makeText(this, "当前设备不支持小窗播放", Toast.LENGTH_SHORT).show() }
        }
        root.addView(HorizontalScrollView(this).apply { isFillViewport = true; addView(tools) }); setContentView(root)
        root.setOnApplyWindowInsetsListener { v, i -> v.setPadding(i.systemWindowInsetLeft, i.systemWindowInsetTop, i.systemWindowInsetRight, i.systemWindowInsetBottom); i }
        future = MediaController.Builder(this, SessionToken(this, ComponentName(this, PlaybackService::class.java))).buildAsync()
        future.addListener({ try { controller = future.get(); view.player = controller
            controller?.addListener(object : Player.Listener {
                override fun onVideoSizeChanged(videoSize: VideoSize) { if (isInPictureInPictureMode) setPictureInPictureParams(pipParams()) }
            }) } catch (e: Exception) { Toast.makeText(this, "无法连接播放器", Toast.LENGTH_LONG).show(); finish() } }, { main.post(it) })
    }
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (!choosingSubtitle && controller?.isPlaying == true && !getSharedPreferences("playback", MODE_PRIVATE).getBoolean("audioOnly", false)) {
            try { enterPictureInPictureMode(pipParams()) } catch (_: Exception) { /* onStop pauses when PiP is unavailable. */ }
        }
    }
    override fun onStop() {
        if (!getSharedPreferences("playback", MODE_PRIVATE).getBoolean("audioOnly", false) && !isChangingConfigurations && !isInPictureInPictureMode) controller?.pause()
        super.onStop()
    }
    override fun onPictureInPictureModeChanged(inPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(inPictureInPictureMode, newConfig)
        tools.visibility = if (inPictureInPictureMode) View.GONE else View.VISIBLE
        view.useController = !inPictureInPictureMode
    }
    override fun onDestroy() {
        if (isFinishing && !getSharedPreferences("playback", MODE_PRIVATE).getBoolean("audioOnly", false)) controller?.pause()
        view.player = null; MediaController.releaseFuture(future); super.onDestroy()
    }
}
