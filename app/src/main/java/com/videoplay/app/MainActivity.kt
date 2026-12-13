package com.videoplay.app

import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.doOnAttach
import androidx.core.view.WindowInsetsControllerCompat
import androidx.documentfile.provider.DocumentFile
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import androidx.webkit.WebViewAssetLoader
import com.google.common.util.concurrent.ListenableFuture
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private lateinit var contentRoot: FrameLayout
    private lateinit var controllerFuture: ListenableFuture<MediaController>
    private var controller: MediaController? = null
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private var picker: Pair<Int, String>? = null
    private var exportData = ""
    private var lastError: String? = null
    private val poll = object : Runnable {
        override fun run() {
            controller?.let { p ->
                val error = p.playerError?.localizedMessage
                if (error != null && error != lastError) { lastError = error; js("window.nativeError && window.nativeError(${JSONObject.quote(error)})") }
                val status = JSONObject().put("id", p.currentMediaItem?.mediaId).put("playing", p.isPlaying)
                    .put("position", p.currentPosition / 1000.0).put("duration", if (p.duration > 0) p.duration / 1000.0 else 0)
                    .put("audioOnly", getSharedPreferences("playback", MODE_PRIVATE).getBoolean("audioOnly", false))
                    .put("sleepUntil", getSharedPreferences("playback", MODE_PRIVATE).getLong("sleepUntil", 0))
                    .put("speed", p.playbackParameters.speed.toDouble()).put("volume", p.volume.toDouble())
                    .put("repeat", when (p.repeatMode) { Player.REPEAT_MODE_ONE -> "one"; Player.REPEAT_MODE_ALL -> "all"; else -> "off" })
                js("window.nativeStatus && window.nativeStatus($status)")
            }
            main.postDelayed(this, 500)
        }
    }
    private val choose = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val pending = picker ?: return@registerForActivityResult
        picker = null
        val id = pending.first
        if (result.resultCode != RESULT_OK || result.data == null) { reply(id, null); return@registerForActivityResult }
        val data = result.data!!
        io.execute {
            try {
                val uri = data.data
                when (pending.second) {
                    "scan" -> { requireNotNull(uri); persist(uri); reply(id, scanTree(uri)) }
                    "files" -> {
                        val uris = (data.clipData?.let { clip -> (0 until clip.itemCount).map { clip.getItemAt(it).uri } } ?: listOfNotNull(uri))
                        val tracks = JSONArray()
                        uris.forEach { u -> persist(u); fileTrack(u, "files", "单独打开的文件")?.let(tracks::put) }
                        reply(id, JSONObject().put("source", JSONObject().put("id", "files").put("name", "单独打开的文件")).put("tracks", tracks))
                    }
                    "image" -> { requireNotNull(uri); reply(id, cover(uri)) }
                    "export" -> { requireNotNull(uri); contentResolver.openOutputStream(uri, "wt")!!.bufferedWriter().use { it.write(exportData) }; exportData = ""; reply(id, true) }
                    "import" -> {
                        requireNotNull(uri)
                        val bytes = contentResolver.openInputStream(uri)!!.use { stream ->
                            val output = ByteArrayOutputStream(); val buffer = ByteArray(8192)
                            while (true) {
                                val count = stream.read(buffer); if (count < 0) break
                                output.write(buffer, 0, count)
                                require(output.size() <= 16 * 1024 * 1024) { "备份不能超过 16 MB" }
                            }
                            output.toByteArray()
                        }
                        require(bytes.size <= 16 * 1024 * 1024) { "备份不能超过 16 MB" }
                        reply(id, bytes.toString(Charsets.UTF_8))
                    }
                }
            } catch (e: Exception) { reply(id, null, "操作失败：${e.message}") }
        }
    }
    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        web = WebView(this)
        contentRoot = FrameLayout(this).apply {
            addView(web, FrameLayout.LayoutParams(-1, -1))
        }
        // Size the WebView viewport inside the safe area, including on target SDK 35.
        // Padding the WebView itself does not reliably inset fixed HTML elements.
        ViewCompat.setOnApplyWindowInsetsListener(contentRoot) { root, insets ->
            val safeArea = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            root.setPadding(safeArea.left, safeArea.top, safeArea.right, safeArea.bottom)
            // The native container owns safe-area padding; do not apply it again in WebView.
            WindowInsetsCompat.CONSUMED
        }
        applyNativeTheme(getSharedPreferences("appearance", MODE_PRIVATE).getString("theme", "terracotta") ?: "terracotta")
        web.settings.apply { javaScriptEnabled = true; domStorageEnabled = true; allowFileAccess = false; allowContentAccess = false; setSupportMultipleWindows(false) }
        val loader = WebViewAssetLoader.Builder().addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build()
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                return loader.shouldInterceptRequest(request.url) ?: WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(byteArrayOf()))
            }
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true
        }
        web.addJavascriptInterface(Bridge(), "Android")
        setContentView(contentRoot)
        contentRoot.doOnAttach { ViewCompat.requestApplyInsets(it) }
        controllerFuture = MediaController.Builder(this, SessionToken(this, ComponentName(this, PlaybackService::class.java))).buildAsync()
        controllerFuture.addListener({
            try {
                controller = controllerFuture.get()
                controller?.addListener(object : Player.Listener {
                    override fun onPlayerError(error: PlaybackException) { lastError = error.localizedMessage ?: "此文件无法播放"; js("window.nativeError && window.nativeError(${JSONObject.quote(lastError)})") }
                })
            } catch (e: Exception) { lastError = "播放器初始化失败：${e.message}" }
        }, { main.post(it) })
        web.loadUrl("https://appassets.androidplatform.net/assets/index.html")
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                web.evaluateJavascript("window.handleBack ? window.handleBack() : false") { handled ->
                    if (handled != "true") moveTaskToBack(true)
                }
            }
        })
    }
    override fun onStart() { super.onStart(); main.post(poll) }
    override fun onStop() { main.removeCallbacks(poll); super.onStop() }
    private fun applyNativeTheme(themeId: String) {
        val theme = ThemePalette.resolve(themeId)
        window.statusBarColor = theme.bg
        window.navigationBarColor = theme.bg
        web.setBackgroundColor(theme.bg)
        contentRoot.setBackgroundColor(theme.bg)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = !theme.dark
            isAppearanceLightNavigationBars = !theme.dark
        }
        getSharedPreferences("appearance", MODE_PRIVATE).edit().putString("theme", theme.id).apply()
    }
    private fun js(code: String) { main.post { if (!isDestroyed) web.evaluateJavascript(code, null) } }
    private fun reply(id: Int, value: Any?, error: String? = null) {
        val encoded = when (value) { null -> "null"; is JSONObject, is JSONArray, is Boolean, is Number -> value.toString(); else -> JSONObject.quote(value.toString()) }
        js("window.nativeReply && window.nativeReply($id,$encoded,${error?.let(JSONObject::quote) ?: "null"})")
    }
    private fun persist(uri: Uri) { contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
    private fun pick(id: Int, op: String, intent: Intent) {
        check(picker == null) { "请先完成当前文件选择" }
        picker = id to op
        try { choose.launch(intent) } catch (e: Exception) { picker = null; throw e }
    }
    private fun scanTree(uri: Uri): JSONObject {
        val root = DocumentFile.fromTreeUri(this, uri) ?: error("目录不可用")
        check(root.canRead()) { "目录授权已失效，请重新选择目录" }
        val tracks = JSONArray()
        val todo = ArrayDeque<Pair<DocumentFile, String>>()
        val seen = HashSet<String>()
        todo.add(root to (root.name ?: "视频目录"))
        while (todo.isNotEmpty()) {
            val (dir, path) = todo.removeFirst()
            if (!seen.add(dir.uri.toString())) continue
            check(seen.size <= 10000 && tracks.length() <= 100000) { "目录过大，请选择更小的子目录" }
            for (file in dir.listFiles()) {
                if (file.isDirectory) todo.add(file to "$path/${file.name}")
                else if (isVideo(file.name ?: "", file.type)) tracks.put(JSONObject().put("id", file.uri.toString()).put("uri", file.uri.toString()).put("name", file.name).put("size", file.length()).put("sourceId", uri.toString()).put("folder", path).put("added", System.currentTimeMillis()))
            }
        }
        return JSONObject().put("source", JSONObject().put("id", uri.toString()).put("name", root.name ?: "视频目录")).put("tracks", tracks)
    }
    private fun isVideo(name: String, mime: String?) = mime?.startsWith("video/") == true || Regex("\\.(mp4|m4v|mkv|webm|mov|avi|3gp|ts|m2ts|mpeg|mpg|wmv|flv|ogv)$", RegexOption.IGNORE_CASE).containsMatchIn(name)
    private fun fileTrack(uri: Uri, source: String, folder: String): JSONObject? {
        var name = uri.lastPathSegment ?: "视频"; var length = 0L
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
            if (it.moveToFirst()) { name = it.getString(0); if (!it.isNull(1)) length = it.getLong(1) }
        }
        if (!isVideo(name, contentResolver.getType(uri))) return null
        return JSONObject().put("id", uri.toString()).put("uri", uri.toString()).put("name", name).put("size", length).put("folder", folder).put("sourceId", source).put("added", System.currentTimeMillis())
    }
    private fun cover(uri: Uri): String {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        contentResolver.openInputStream(uri)!!.use { BitmapFactory.decodeStream(it, null, bounds) }
        require(bounds.outWidth > 0 && bounds.outHeight > 0) { "不支持的图片格式" }
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 1024) sample *= 2
        val bmp = contentResolver.openInputStream(uri)!!.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) } ?: error("无法读取图片")
        val scaled = Bitmap.createScaledBitmap(bmp, maxOf(1, bmp.width * 512 / maxOf(bmp.width, bmp.height)), maxOf(1, bmp.height * 512 / maxOf(bmp.width, bmp.height)), true)
        val out = ByteArrayOutputStream(); scaled.compress(Bitmap.CompressFormat.JPEG, 82, out)
        if (scaled !== bmp) scaled.recycle(); bmp.recycle()
        return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }
    private fun showPlayer() { startActivity(Intent(this, PlayerActivity::class.java)) }
    private fun audio(p: Player, enabled: Boolean) {
        getSharedPreferences("playback", MODE_PRIVATE).edit().putBoolean("audioOnly", enabled).apply()
        p.trackSelectionParameters = p.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, enabled).build()
    }
    inner class Bridge {
        @JavascriptInterface fun request(raw: String) {
            main.post {
                var id = -1
                try {
                    val req = JSONObject(raw); id = req.getInt("id")
                    when (val op = req.getString("op")) {
                        "theme" -> { applyNativeTheme(req.optString("themeId", "terracotta")); reply(id, true) }
                        "init", "play", "command", "reorder" -> {
                            // Queue calls until the asynchronous MediaController connection completes.
                            val callId = id
                            controllerFuture.addListener({ try { val p = controller ?: controllerFuture.get().also { controller = it }; handlePlayer(callId, op, req, p) } catch (e: Exception) { reply(callId, null, e.message ?: "播放器不可用") } }, { main.post(it) })
                        }
                        "scan" -> {
                            val source = req.optString("sourceId")
                            if (source.startsWith("content://")) io.execute { try { reply(req.getInt("id"), scanTree(Uri.parse(source))) } catch (e: Exception) { reply(req.getInt("id"), null, "扫描失败，请重新选择目录授权：${e.message}") } }
                            else pick(id, op, Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION))
                        }
                        "files", "image", "import" -> pick(id, op, Intent(Intent.ACTION_OPEN_DOCUMENT).apply { addCategory(Intent.CATEGORY_OPENABLE); type = when(op) { "image" -> "image/*"; "import" -> "application/json"; else -> "video/*" }; putExtra(Intent.EXTRA_ALLOW_MULTIPLE, op == "files"); addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) })
                        "export" -> { exportData = req.getString("data"); pick(id, op, Intent(Intent.ACTION_CREATE_DOCUMENT).apply { addCategory(Intent.CATEGORY_OPENABLE); type = "application/json"; putExtra(Intent.EXTRA_TITLE, "videoplay-backup.json") }) }
                        else -> error("未知操作")
                    }
                } catch (e: Exception) { reply(id, null, e.message ?: "操作失败") }
            }
        }
    }
    private fun handlePlayer(id: Int, op: String, req: JSONObject, p: MediaController) {
        when (op) {
            "init" -> {
                val positions = JSONObject()
                getSharedPreferences("positions", MODE_PRIVATE).all.forEach { (k,v) -> if (v is Long) positions.put(k, v / 1000.0) }
                val ids = JSONArray(); for (i in 0 until p.mediaItemCount) ids.put(p.getMediaItemAt(i).mediaId)
                reply(id, JSONObject().put("sleepUntil", getSharedPreferences("playback", MODE_PRIVATE).getLong("sleepUntil", 0)).put("positions", positions).put("ids", ids).put("id", p.currentMediaItem?.mediaId).put("audioOnly", getSharedPreferences("playback", MODE_PRIVATE).getBoolean("audioOnly", false))); return
            }
            "play" -> {
                lastError = null
                val items = req.getJSONArray("items")
                require(items.length() > 0)
                val media = (0 until items.length()).map { i ->
                    val t = items.getJSONObject(i); val uri = Uri.parse(t.getString("uri")); require(uri.scheme == "content") { "只允许播放已授权的本地文件" }
                    MediaItem.Builder().setMediaId(t.getString("id")).setUri(uri).setMediaMetadata(PlaybackMetadata.create(this, t.getString("name"))).build()
                }
                val index = req.getInt("index").coerceIn(0, media.lastIndex)
                val pos = getSharedPreferences("positions", MODE_PRIVATE).getLong(media[index].mediaId, 0)
                checkpoint(p)
                p.setMediaItems(media, index, pos)
                p.setPlaybackSpeed(req.optDouble("speed", 1.0).toFloat().coerceIn(.5f, 3f))
                p.volume = req.optDouble("volume", 1.0).toFloat().coerceIn(0f, 1f)
                p.repeatMode = repeat(req.optString("repeat"))
                audio(p, req.optBoolean("audioOnly")); p.prepare(); p.play()
                if (!req.optBoolean("audioOnly")) showPlayer()
            }
            "reorder" -> {
                val ids = req.getJSONArray("ids")
                require(ids.length() == p.mediaItemCount)
                // Move items in-place so the current media and its position survive shuffle changes.
                for (target in 0 until ids.length()) {
                    val itemId = ids.getString(target)
                    val from = (target until p.mediaItemCount).first { p.getMediaItemAt(it).mediaId == itemId }
                    if (from != target) p.moveMediaItem(from, target)
                }
            }
            "command" -> when (req.getString("action")) {
                "stop" -> { checkpoint(p); p.stop(); p.clearMediaItems() }
                "toggle" -> if (p.isPlaying) p.pause() else {
                    if (p.playbackState == Player.STATE_ENDED) p.seekTo(0)
                    if (p.playbackState == Player.STATE_IDLE) p.prepare()
                    p.play()
                }
                "next" -> { checkpoint(p); if (p.hasNextMediaItem()) p.seekToNextMediaItem() }
                "previous" -> { checkpoint(p); if (p.hasPreviousMediaItem()) p.seekToPreviousMediaItem() else p.seekTo(0) }
                "index" -> { checkpoint(p); val index = req.getInt("index"); require(index in 0 until p.mediaItemCount); p.seekTo(index, getSharedPreferences("positions", MODE_PRIVATE).getLong(p.getMediaItemAt(index).mediaId, 0)); p.play() }
                "seek" -> p.seekTo((req.getDouble("seconds") * 1000).toLong().coerceIn(0, if (p.duration > 0) p.duration else Long.MAX_VALUE))
                "speed" -> p.setPlaybackSpeed(req.getDouble("speed").toFloat().coerceIn(.5f, 3f))
                "volume" -> p.volume = req.getDouble("volume").toFloat().coerceIn(0f, 1f)
                "repeat" -> p.repeatMode = repeat(req.getString("mode"))
                "audio" -> { audio(p, req.getBoolean("enabled")); if (!req.getBoolean("enabled")) showPlayer() }
                "show" -> { audio(p, false); showPlayer() }
                "sleep" -> {
                    val minutes = req.getInt("minutes").coerceIn(0, 180)
                    // The service owns the timer so it survives destroying this activity.
                    startService(Intent(this, PlaybackService::class.java).setAction("sleep").putExtra("minutes", minutes))
                }
            }
        }
        reply(id, true)
    }
    private fun checkpoint(p: Player) {
        val id = p.currentMediaItem?.mediaId ?: return
        if (p.playbackState != Player.STATE_IDLE) getSharedPreferences("positions", MODE_PRIVATE).edit()
            .putLong(id, if (p.playbackState == Player.STATE_ENDED) 0 else p.currentPosition.coerceAtLeast(0)).apply()
    }
    private fun repeat(mode: String) = when (mode) { "one" -> Player.REPEAT_MODE_ONE; "all" -> Player.REPEAT_MODE_ALL; else -> Player.REPEAT_MODE_OFF }
    override fun onDestroy() {
        main.removeCallbacksAndMessages(null); io.shutdown(); MediaController.releaseFuture(controllerFuture)
        web.removeJavascriptInterface("Android"); web.destroy(); super.onDestroy()
    }
}
