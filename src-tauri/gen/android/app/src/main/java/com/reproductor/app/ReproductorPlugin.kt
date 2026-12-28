package com.reproductor.app

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ComponentName
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.common.util.concurrent.ListenableFuture
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.lang.ref.WeakReference
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

private const val GITHUB_REPO = "eugeniocvz222-sketch/helio"

@TauriPlugin
class ReproductorPlugin(private val activity: Activity) : Plugin(activity) {
    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var controller: MediaController? = null
    private var webViewRef: WeakReference<WebView>? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private val bgExecutor = Executors.newSingleThreadExecutor()
    private val artworkCache = LinkedHashMap<String, ByteArray>(24, 0.75f, true)
    private var isResumed = true
    private var lastError: String? = null
    private val pendingActions = ArrayList<(MediaController) -> Unit>()

    private val progressTicker = object : Runnable {
        override fun run() {
            val ctrl = controller
            if (isResumed && ctrl != null && ctrl.isPlaying) {
                emitState()
                mainHandler.postDelayed(this, 500L)
            }
        }
    }

    override fun load(webView: WebView) {
        webViewRef = WeakReference(webView)
        PlaybackService.onSleepChanged = {
            mainHandler.post { emitState() }
        }
        ensureController()
    }

    override fun onResume() {
        isResumed = true
        ensureController()
        emitState()
        restartTicker()
    }

    override fun onPause() {
        isResumed = false
        mainHandler.removeCallbacks(progressTicker)
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(progressTicker)
        PlaybackService.onSleepChanged = null
        controllerFuture?.let { MediaController.releaseFuture(it) }
        controllerFuture = null
        controller = null
        bgExecutor.shutdownNow()
    }

    private fun ensureController() {
        if (controller != null || controllerFuture != null) return
        val token = SessionToken(activity, ComponentName(activity, PlaybackService::class.java))
        val future = MediaController.Builder(activity, token).buildAsync()
        controllerFuture = future
        future.addListener({
            try {
                val ctrl = future.get()
                controller = ctrl
                ctrl.addListener(object : Player.Listener {
                    override fun onIsPlayingChanged(isPlaying: Boolean) {
                        if (isPlaying) lastError = null
                        emitState()
                        restartTicker()
                    }

                    override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                        lastError = null
                        emitState()
                    }

                    override fun onPlaybackStateChanged(playbackState: Int) {
                        emitState()
                        restartTicker()
                    }

                    override fun onRepeatModeChanged(repeatMode: Int) {
                        emitState()
                    }

                    override fun onPlayerError(error: PlaybackException) {
                        lastError = "No se pudo abrir esta canción."
                        emitState()
                    }
                })
                val copy = ArrayList(pendingActions)
                pendingActions.clear()
                copy.forEach { it(ctrl) }
                emitState()
                restartTicker()
            } catch (_: Exception) {
                controllerFuture = null
            }
        }, ContextCompat.getMainExecutor(activity))
    }

    private fun withController(action: (MediaController) -> Unit) {
        mainHandler.post {
            val ctrl = controller
            if (ctrl != null) {
                action(ctrl)
            } else {
                pendingActions.add(action)
                ensureController()
            }
        }
    }

    private fun restartTicker() {
        mainHandler.removeCallbacks(progressTicker)
        if (isResumed && controller?.isPlaying == true) {
            mainHandler.postDelayed(progressTicker, 500L)
        }
    }

    private fun buildStateObject(): JSObject {
        val ctrl = controller
        val repeatStr = when (ctrl?.repeatMode) {
            Player.REPEAT_MODE_ALL -> "all"
            Player.REPEAT_MODE_ONE -> "one"
            else -> "off"
        }
        val currentId = ctrl?.currentMediaItem?.mediaId?.toLongOrNull()
        val duration = ctrl?.duration?.takeIf { it > 0 } ?: 0L
        return JSObject().apply {
            put("isPlaying", ctrl?.isPlaying ?: false)
            put("currentId", currentId ?: JSONObject.NULL)
            put("queueIndex", ctrl?.currentMediaItemIndex ?: -1)
            put("positionMs", ctrl?.currentPosition?.coerceAtLeast(0L) ?: 0L)
            put("durationMs", duration)
            put("repeatMode", repeatStr)
            put("sleepMode", PlaybackService.sleepMode)
            put("sleepEndsAt", PlaybackService.sleepEndsAt ?: JSONObject.NULL)
            put("error", lastError ?: JSONObject.NULL)
        }
    }

    private fun emitState() {
        val wv = webViewRef?.get() ?: return
        val json = buildStateObject().toString()
        val js = "window.dispatchEvent(new CustomEvent('reproductor-native-state',{detail:$json}));"
        mainHandler.post {
            try {
                wv.evaluateJavascript(js, null)
            } catch (_: Exception) {
                // ignore if WebView is torn down
            }
        }
    }

    private fun loadArtworkBytes(path: String?): ByteArray? {
        if (path.isNullOrBlank()) return null
        synchronized(artworkCache) {
            artworkCache[path]?.let { return it }
        }
        val file = File(path)
        if (!file.isFile) return null
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(path, bounds)
            var sample = 1
            val maxDim = 512
            while (bounds.outWidth / sample > maxDim || bounds.outHeight / sample > maxDim) {
                sample *= 2
            }
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            val bmp = BitmapFactory.decodeFile(path, opts) ?: return null
            val out = ByteArrayOutputStream()
            bmp.compress(Bitmap.CompressFormat.JPEG, 80, out)
            bmp.recycle()
            val bytes = out.toByteArray()
            if (bytes.size <= 350_000) {
                synchronized(artworkCache) {
                    artworkCache[path] = bytes
                }
                bytes
            } else null
        } catch (_: Exception) {
            null
        }
    }

    @Command
    fun setQueue(invoke: Invoke) {
        val args = invoke.getArgs()
        val arr = args.optJSONArray("tracks")
        if (arr == null) {
            invoke.reject("Lista de canciones inválida.")
            return
        }
        val startIndex = args.optInt("startIndex", 0)
        val autoPlay = args.optBoolean("autoPlay", true)
        val startPositionMs = args.optLong("startPositionMs", 0L).coerceAtLeast(0L)

        val rawItems = ArrayList<JSONObject>(arr.length())
        for (i in 0 until arr.length()) {
            arr.optJSONObject(i)?.let { rawItems.add(it) }
        }

        bgExecutor.execute {
            val mediaItems = rawItems.map { obj ->
                val id = obj.optLong("id", 0L)
                val path = obj.optString("path", "")
                val title = obj.optString("title", "Sin título")
                val artist = obj.optString("artist", "")
                val album = obj.optString("album", "")
                val coverPath = if (obj.isNull("coverPath")) null else obj.optString("coverPath")
                val metaBuilder = MediaMetadata.Builder()
                    .setTitle(title)
                    .setArtist(artist)
                    .setAlbumTitle(album)
                loadArtworkBytes(coverPath)?.let {
                    metaBuilder.setArtworkData(it, MediaMetadata.PICTURE_TYPE_FRONT_COVER)
                }
                MediaItem.Builder()
                    .setMediaId(id.toString())
                    .setUri(Uri.fromFile(File(path)))
                    .setMediaMetadata(metaBuilder.build())
                    .build()
            }

            withController { ctrl ->
                val safeIndex = if (mediaItems.isEmpty()) 0 else startIndex.coerceIn(0, mediaItems.size - 1)
                lastError = null
                ctrl.setMediaItems(mediaItems, safeIndex, startPositionMs)
                ctrl.prepare()
                ctrl.playWhenReady = autoPlay
                emitState()
                restartTicker()
                invoke.resolve(JSObject())
            }
        }
    }

    @Command
    fun play(invoke: Invoke) {
        ensureNotificationPermission()
        withController { ctrl ->
            ctrl.play()
            emitState()
            restartTicker()
            invoke.resolve(JSObject())
        }
    }

    @Command
    fun pause(invoke: Invoke) {
        withController { ctrl ->
            ctrl.pause()
            emitState()
            restartTicker()
            invoke.resolve(JSObject())
        }
    }

    @Command
    fun next(invoke: Invoke) {
        withController { ctrl ->
            if (ctrl.hasNextMediaItem()) {
                ctrl.seekToNextMediaItem()
            } else if (ctrl.repeatMode != Player.REPEAT_MODE_OFF && ctrl.mediaItemCount > 0) {
                ctrl.seekTo(0, 0L)
            }
            emitState()
            invoke.resolve(JSObject())
        }
    }

    @Command
    fun prev(invoke: Invoke) {
        withController { ctrl ->
            if (ctrl.currentPosition > 3000L) {
                ctrl.seekTo(0L)
            } else if (ctrl.hasPreviousMediaItem()) {
                ctrl.seekToPreviousMediaItem()
            } else if (ctrl.repeatMode != Player.REPEAT_MODE_OFF && ctrl.mediaItemCount > 0) {
                ctrl.seekTo(ctrl.mediaItemCount - 1, 0L)
            } else {
                ctrl.seekTo(0L)
            }
            emitState()
            invoke.resolve(JSObject())
        }
    }

    @Command
    fun seek(invoke: Invoke) {
        val posMs = invoke.getArgs().optLong("positionMs", 0L).coerceAtLeast(0L)
        withController { ctrl ->
            ctrl.seekTo(posMs)
            emitState()
            invoke.resolve(JSObject())
        }
    }

    @Command
    fun setRepeat(invoke: Invoke) {
        val mode = invoke.getArgs().optString("mode", "off")
        withController { ctrl ->
            ctrl.repeatMode = when (mode) {
                "all" -> Player.REPEAT_MODE_ALL
                "one" -> Player.REPEAT_MODE_ONE
                else -> Player.REPEAT_MODE_OFF
            }
            emitState()
            invoke.resolve(JSObject())
        }
    }

    @Command
    fun setSleepTimer(invoke: Invoke) {
        val args = invoke.getArgs()
        val mode = args.optString("mode", "off")
        val minutes = args.optInt("minutes", 0)
        PlaybackService.setSleepTimer(mode, minutes)
        invoke.resolve(JSObject())
    }

    @Command
    fun setEqualizer(invoke: Invoke) {
        val args = invoke.getArgs()
        val arr = args.optJSONArray("bands")
        if (arr == null) {
            invoke.reject("Bandas del ecualizador inválidas.")
            return
        }
        val bands = FloatArray(arr.length()) { i -> arr.optDouble(i, 0.0).toFloat() }
        PlaybackService.setEqualizer(
            args.optBoolean("enabled", false),
            bands,
            args.optInt("bassBoost", 0)
        )
        invoke.resolve(JSObject())
    }

    @Command
    fun setPlaybackParams(invoke: Invoke) {
        val args = invoke.getArgs()
        PlaybackService.setPlaybackParams(
            args.optDouble("speed", 1.0).toFloat(),
            args.optDouble("pitch", 1.0).toFloat()
        )
        invoke.resolve(JSObject())
    }

    @Command
    fun setAudioOptions(invoke: Invoke) {
        val args = invoke.getArgs()
        PlaybackService.setAudioOptions(
            args.optDouble("replayGainLinear", 1.0).toFloat(),
            args.optInt("crossfadeSecs", 0),
            args.optBoolean("autoResumeBt", false)
        )
        invoke.resolve(JSObject())
    }

    private fun sanitizePngName(raw: String): String {
        val base = raw.substringAfterLast('/').substringAfterLast('\\')
            .replace(Regex("[\\p{Cntrl}:*?\"<>|]"), "_")
            .trim()
            .let { if (it.endsWith(".png", ignoreCase = true)) it.dropLast(4) else it }
            .trim('.', ' ')
            .take(80)
        return "${base.ifEmpty { "Helio" }}.png"
    }

    private fun isPng(bytes: ByteArray): Boolean {
        return bytes.size > 8 &&
            bytes[0] == 0x89.toByte() &&
            bytes[1] == 'P'.code.toByte() &&
            bytes[2] == 'N'.code.toByte() &&
            bytes[3] == 'G'.code.toByte()
    }

    /** Guarda el PNG y devuelve la ruta (o URI) para la interfaz y la URI para compartir. */
    private fun savePng(bytes: ByteArray, filename: String): Pair<String, Uri> {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = activity.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, filename)
                put(MediaStore.Images.Media.MIME_TYPE, "image/png")
                put(
                    MediaStore.Images.Media.RELATIVE_PATH,
                    "${Environment.DIRECTORY_PICTURES}/Helio"
                )
                put(MediaStore.Images.Media.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                ?: throw IOException("MediaStore insert failed")
            try {
                val stream = resolver.openOutputStream(uri)
                    ?: throw IOException("MediaStore stream unavailable")
                stream.use { it.write(bytes) }
                val done = ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }
                resolver.update(uri, done, null, null)
            } catch (e: Exception) {
                resolver.delete(uri, null, null)
                throw e
            }
            return Pair(uri.toString(), uri)
        }

        val picturesDir = activity.getExternalFilesDir(Environment.DIRECTORY_PICTURES)
            ?: throw IOException("External storage unavailable")
        val dir = File(picturesDir, "Helio")
        if (!dir.isDirectory && !dir.mkdirs()) throw IOException("Could not create folder")
        val file = File(dir, filename)
        file.writeBytes(bytes)
        val uri = FileProvider.getUriForFile(
            activity,
            "${activity.packageName}.fileprovider",
            file
        )
        return Pair(file.absolutePath, uri)
    }

    @Command
    fun saveOrShareImage(invoke: Invoke) {
        val args = invoke.getArgs()
        val base64Png = args.optString("base64Png", "")
        val filename = sanitizePngName(args.optString("filename", ""))
        val share = args.optBoolean("share", false)

        bgExecutor.execute {
            try {
                val bytes = Base64.decode(
                    base64Png.trim().removePrefix("data:image/png;base64,"),
                    Base64.DEFAULT
                )
                if (!isPng(bytes)) {
                    invoke.reject("La imagen no es válida.")
                    return@execute
                }
                val (savedPath, uri) = savePng(bytes, filename)
                val response = JSObject().apply { put("path", savedPath) }
                if (!share) {
                    invoke.resolve(response)
                    return@execute
                }

                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "image/png"
                    putExtra(Intent.EXTRA_STREAM, uri)
                    clipData = ClipData.newRawUri(filename, uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                mainHandler.post {
                    try {
                        activity.startActivity(Intent.createChooser(sendIntent, "Compartir imagen"))
                        invoke.resolve(response)
                    } catch (_: Exception) {
                        invoke.reject("La imagen se guardó, pero no se pudo abrir el menú para compartir.")
                    }
                }
            } catch (_: IllegalArgumentException) {
                invoke.reject("La imagen no es válida.")
            } catch (_: Exception) {
                invoke.reject("No se pudo guardar la imagen.")
            }
        }
    }

    @Command
    fun getState(invoke: Invoke) {
        mainHandler.post {
            invoke.resolve(buildStateObject())
        }
    }

    private fun hasStorageAccess(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            ContextCompat.checkSelfPermission(
                activity,
                Manifest.permission.READ_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED
        }
    }

    private fun ensureNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (
                ContextCompat.checkSelfPermission(
                    activity,
                    Manifest.permission.POST_NOTIFICATIONS
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                ActivityCompat.requestPermissions(
                    activity,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    1002
                )
            }
        }
    }

    @Command
    fun checkStoragePermission(invoke: Invoke) {
        invoke.resolve(JSObject().apply {
            put("granted", hasStorageAccess())
            put("sdkInt", Build.VERSION.SDK_INT)
        })
    }

    @Command
    fun requestStoragePermission(invoke: Invoke) {
        ensureNotificationPermission()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            if (!Environment.isExternalStorageManager()) {
                try {
                    val intent = Intent(
                        Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                        Uri.parse("package:${activity.packageName}")
                    )
                    activity.startActivity(intent)
                } catch (_: Exception) {
                    val fallback = Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)
                    activity.startActivity(fallback)
                }
            }
        } else {
            ActivityCompat.requestPermissions(
                activity,
                arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE),
                1001
            )
        }
        invoke.resolve(JSObject().apply {
            put("granted", hasStorageAccess())
            put("sdkInt", Build.VERSION.SDK_INT)
        })
    }

    @Command
    fun pickFolderTree(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        startActivityForResult(invoke, intent, "onFolderPicked")
    }

    @ActivityCallback
    fun onFolderPicked(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK || result.data?.data == null) {
            invoke.resolve(JSObject().apply {
                put("path", JSONObject.NULL)
                put("cancelled", true)
            })
            return
        }
        val uri = result.data!!.data!!
        val path = resolveTreeUriToPath(uri)
        invoke.resolve(JSObject().apply {
            if (path != null) put("path", path) else put("path", JSONObject.NULL)
            put("cancelled", false)
        })
    }

    private fun resolveTreeUriToPath(uri: Uri): String? {
        return try {
            val docId = DocumentsContract.getTreeDocumentId(uri) ?: return null
            val parts = docId.split(":", limit = 2)
            val volume = parts.getOrNull(0) ?: return null
            val relative = parts.getOrNull(1)?.trimStart('/') ?: ""
            val base = if (volume.equals("primary", ignoreCase = true)) {
                Environment.getExternalStorageDirectory().absolutePath
            } else {
                "/storage/$volume"
            }
            if (relative.isEmpty()) base else "$base/$relative"
        } catch (_: Exception) {
            null
        }
    }

    private fun parseVersionParts(raw: String): List<Int> {
        val clean = raw.trim().removePrefix("v").removePrefix("V").substringBefore("-")
        return clean.split(".").map { it.toIntOrNull() ?: 0 }
    }

    private fun isNewerVersion(latest: String, current: String): Boolean {
        val a = parseVersionParts(latest)
        val b = parseVersionParts(current)
        val maxLen = maxOf(a.size, b.size)
        for (i in 0 until maxLen) {
            val av = a.getOrElse(i) { 0 }
            val bv = b.getOrElse(i) { 0 }
            if (av != bv) return av > bv
        }
        return false
    }

    private fun emitUpdateProgress(percent: Int, downloadedBytes: Long, totalBytes: Long) {
        val wv = webViewRef?.get() ?: return
        val payload = JSObject().apply {
            put("percent", percent)
            put("downloadedBytes", downloadedBytes)
            put("totalBytes", totalBytes)
        }.toString()
        val js = "window.dispatchEvent(new CustomEvent('reproductor-update-progress',{detail:$payload}));"
        mainHandler.post {
            try {
                wv.evaluateJavascript(js, null)
            } catch (_: Exception) {
                // ignore if WebView is torn down
            }
        }
    }

    @Command
    fun getAppVersion(invoke: Invoke) {
        invoke.resolve(JSObject().apply {
            put("versionName", BuildConfig.VERSION_NAME)
            put("versionCode", BuildConfig.VERSION_CODE)
            put("repo", GITHUB_REPO)
        })
    }

    @Command
    fun checkUpdate(invoke: Invoke) {
        val currentVersion = BuildConfig.VERSION_NAME
        bgExecutor.execute {
            var conn: HttpURLConnection? = null
            try {
                val url = URL("https://api.github.com/repos/$GITHUB_REPO/releases/latest")
                conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8_000
                    readTimeout = 10_000
                    setRequestProperty("Accept", "application/vnd.github+json")
                    setRequestProperty("User-Agent", "Helio-Android/$currentVersion")
                }
                val code = conn.responseCode
                if (code == HttpURLConnection.HTTP_NOT_FOUND) {
                    invoke.resolve(JSObject().apply {
                        put("available", false)
                        put("currentVersion", currentVersion)
                        put("latestVersion", currentVersion)
                        put("notes", "")
                        put("apkUrl", JSONObject.NULL)
                        put("apkSize", 0L)
                        put("releaseUrl", JSONObject.NULL)
                        put("noReleasesYet", true)
                    })
                    return@execute
                }
                if (code != HttpURLConnection.HTTP_OK) {
                    invoke.reject("No se pudo comprobar actualizaciones (HTTP $code).")
                    return@execute
                }
                val text = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                val json = JSONObject(text)
                val tag = json.optString("tag_name", currentVersion)
                val latestVersion = tag.trim().removePrefix("v").removePrefix("V")
                val body = json.optString("body", "").take(600)
                val htmlUrl = if (json.isNull("html_url")) null else json.optString("html_url")
                val assets = json.optJSONArray("assets")

                var apkUrl: String? = null
                var apkSize = 0L
                if (assets != null) {
                    for (i in 0 until assets.length()) {
                        val asset = assets.optJSONObject(i) ?: continue
                        val name = asset.optString("name", "")
                        if (!name.endsWith(".apk", ignoreCase = true)) continue
                        val dlUrl = asset.optString("browser_download_url", "")
                        if (dlUrl.isEmpty()) continue
                        val preferred = name.contains("helio", ignoreCase = true) ||
                            name.contains("reproductor", ignoreCase = true)
                        if (apkUrl == null || preferred) {
                            apkUrl = dlUrl
                            apkSize = asset.optLong("size", 0L)
                            if (preferred) break
                        }
                    }
                }

                val available = apkUrl != null && isNewerVersion(latestVersion, currentVersion)
                invoke.resolve(JSObject().apply {
                    put("available", available)
                    put("currentVersion", currentVersion)
                    put("latestVersion", latestVersion)
                    put("notes", body)
                    put("apkUrl", apkUrl ?: JSONObject.NULL)
                    put("apkSize", apkSize)
                    put("releaseUrl", htmlUrl ?: JSONObject.NULL)
                    put("noReleasesYet", false)
                })
            } catch (_: Exception) {
                invoke.reject("Sin conexión para buscar actualizaciones.")
            } finally {
                conn?.disconnect()
            }
        }
    }

    private fun isAllowedApkUrl(url: String): Boolean {
        return url.startsWith("https://github.com/") ||
            url.startsWith("https://objects.githubusercontent.com/") ||
            url.startsWith("https://release-assets.githubusercontent.com/")
    }

    @Command
    fun downloadAndInstallUpdate(invoke: Invoke) {
        val apkUrl = invoke.getArgs().optString("apkUrl", "").trim()
        if (!isAllowedApkUrl(apkUrl)) {
            invoke.reject("Enlace de actualización no válido.")
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !activity.packageManager.canRequestPackageInstalls()
        ) {
            try {
                val permIntent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${activity.packageName}")
                )
                activity.startActivity(permIntent)
            } catch (_: Exception) {
                // ignore if settings intent unavailable
            }
            invoke.resolve(JSObject().apply {
                put("status", "needs_install_permission")
            })
            return
        }

        bgExecutor.execute {
            var conn: HttpURLConnection? = null
            try {
                val updatesDir = File(activity.cacheDir, "updates").apply {
                    if (exists()) listFiles()?.forEach { it.delete() }
                    mkdirs()
                }
                val apkFile = File(updatesDir, "Helio-update.apk")

                var currentUrl = apkUrl
                var redirects = 0
                while (true) {
                    conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                        instanceFollowRedirects = false
                        requestMethod = "GET"
                        connectTimeout = 10_000
                        readTimeout = 30_000
                        setRequestProperty("User-Agent", "Helio-Android/${BuildConfig.VERSION_NAME}")
                    }
                    val code = conn!!.responseCode
                    if (code in listOf(301, 302, 303, 307, 308)) {
                        val loc = conn!!.getHeaderField("Location")
                        conn!!.disconnect()
                        if (loc.isNullOrBlank() || redirects >= 5 || !loc.startsWith("https://")) {
                            invoke.reject("Redirección de descarga inválida.")
                            return@execute
                        }
                        currentUrl = loc
                        redirects++
                        continue
                    }
                    if (code != HttpURLConnection.HTTP_OK) {
                        invoke.reject("No se pudo descargar la actualización (HTTP $code).")
                        return@execute
                    }
                    break
                }

                val totalBytes = conn!!.contentLengthLong
                var downloaded = 0L
                var lastEmit = 0L
                emitUpdateProgress(0, 0L, totalBytes)

                conn!!.inputStream.use { input ->
                    apkFile.outputStream().use { output ->
                        val buffer = ByteArray(16 * 1024)
                        while (true) {
                            val read = input.read(buffer)
                            if (read <= 0) break
                            output.write(buffer, 0, read)
                            downloaded += read
                            val now = System.currentTimeMillis()
                            if (now - lastEmit >= 150L) {
                                lastEmit = now
                                val pct = if (totalBytes > 0) {
                                    ((downloaded * 100L) / totalBytes).toInt().coerceIn(0, 99)
                                } else -1
                                emitUpdateProgress(pct, downloaded, totalBytes)
                            }
                        }
                    }
                }

                if (apkFile.length() < 500_000L) {
                    apkFile.delete()
                    invoke.reject("El archivo descargado parece incompleto o no es válido.")
                    return@execute
                }

                emitUpdateProgress(100, downloaded, if (totalBytes > 0) totalBytes else downloaded)

                val contentUri = FileProvider.getUriForFile(
                    activity,
                    "${activity.packageName}.fileprovider",
                    apkFile
                )
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(contentUri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                mainHandler.post {
                    try {
                        activity.startActivity(installIntent)
                        invoke.resolve(JSObject().apply {
                            put("status", "installing")
                        })
                    } catch (_: Exception) {
                        invoke.reject("No se pudo abrir el instalador de Android.")
                    }
                }
            } catch (_: Exception) {
                invoke.reject("Error al descargar la actualización. Revisa tu conexión.")
            } finally {
                conn?.disconnect()
            }
        }
    }
}
