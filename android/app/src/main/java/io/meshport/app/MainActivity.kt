package io.meshport.app

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.PowerManager
import android.provider.MediaStore
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : ComponentActivity() {

    private lateinit var root: FrameLayout
    private lateinit var web: WebView
    private lateinit var progress: ProgressBar
    private lateinit var message: TextView
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var coreOrigin: String? = null

    private fun isCore(url: String?): Boolean {
        if (url == null || coreOrigin == null) return false
        val u = Uri.parse(url)
        return "${u.scheme}://${u.authority}" == coreOrigin
    }

    private val scanCode = registerForActivityResult(ScanContract()) { result ->
        val code = result.contents
        if (code != null && isCore(web.url)) {
            // JSON quoting prevents scanned content from becoming executable JavaScript.
            web.evaluateJavascript("window.MeshportEnrollment.acceptScan(${JSONObject.quote(code)})", null)
        }
    }

    inner class QRBridge {
        @JavascriptInterface
        fun scanEnrollment() {
            runOnUiThread {
                if (isCore(web.url)) scanCode.launch(ScanOptions().apply {
                    setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                    setPrompt(getString(R.string.scan_enrollment))
                    setBeepEnabled(false)
                    setOrientationLocked(false)
                })
            }
        }

        @JavascriptInterface
        fun setSystemTheme(isDark: Boolean, bgHex: String) {
            if (!BG_HEX_REGEX.matches(bgHex)) return
            runOnUiThread {
                if (!isCore(web.url)) return@runOnUiThread
                val color = Color.parseColor(bgHex)
                root.setBackgroundColor(color)
                web.setBackgroundColor(color)
                if (Build.VERSION.SDK_INT < 35) {
                    @Suppress("DEPRECATION")
                    window.statusBarColor = color
                    @Suppress("DEPRECATION")
                    window.navigationBarColor = color
                }
                WindowInsetsControllerCompat(window, root).apply {
                    isAppearanceLightStatusBars = !isDark
                    isAppearanceLightNavigationBars = !isDark
                }
            }
        }
    }

    private val pickFiles = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res.resultCode, res.data))
        fileCallback = null
    }
    private val askNotify = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    private val onCore: (String?, String?) -> Unit = { url, err ->
        when {
            url != null -> load(url)
            err == "quit" -> finish()
            err != null -> showMessage(getString(R.string.start_failed, err))
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val initialBg = ContextCompat.getColor(this, R.color.bg)
        root = FrameLayout(this).apply { setBackgroundColor(initialBg) }
        web = WebView(this).apply { setBackgroundColor(initialBg) }
        progress = ProgressBar(this)
        message = TextView(this).apply { setPadding(48, 48, 48, 48); visibility = View.GONE }
        root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.addView(progress, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, android.view.Gravity.CENTER))
        root.addView(message, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, android.view.Gravity.CENTER))
        setContentView(root)
        // edge-to-edge (forced on Android 15): keep content clear of the system bars and the keyboard
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setSupportMultipleWindows(false)
        }
        web.addJavascriptInterface(QRBridge(), "MeshportNative")
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                val u = req.url
                if (isCore(u.toString())) return false
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, u))
                } catch (_: ActivityNotFoundException) { }
                return true
            }

            override fun onPageFinished(view: WebView, url: String) {
                progress.visibility = View.GONE
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, cb: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = cb
                return try {
                    val i = params.createIntent().putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
                    pickFiles.launch(i)
                    true
                } catch (e: ActivityNotFoundException) {
                    fileCallback = null
                    false
                }
            }
        }
        web.setDownloadListener { url, _, contentDisposition, mimetype, _ ->
            saveDownload(url, contentDisposition, mimetype)
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (isCore(web.url)) {
                    web.evaluateJavascript("(window.MeshportBack ? window.MeshportBack() : 'exit')") { result ->
                        if (result != "\"handled\"") {
                            if (web.canGoBack()) web.goBack() else moveTaskToBack(true)
                        }
                    }
                } else {
                    if (web.canGoBack()) web.goBack() else moveTaskToBack(true)
                }
            }
        })

        if (Build.VERSION.SDK_INT >= 33) askNotify.launch(android.Manifest.permission.POST_NOTIFICATIONS)
        askBatteryOnce()

        MeshService.listeners.add(onCore)
        val existing = MeshService.url
        if (existing != null) load(existing) else MeshService.start(this)
    }

    override fun onDestroy() {
        MeshService.listeners.remove(onCore)
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        visible = true
    }

    override fun onPause() {
        visible = false
        super.onPause()
    }

    private fun load(url: String) {
        val u = Uri.parse(url)
        if (u.scheme != "http" || u.host != "127.0.0.1") return
        coreOrigin = "${u.scheme}://${u.authority}"
        message.visibility = View.GONE
        if (web.url == null || !web.url!!.startsWith(url.substringBefore("/auth"))) web.loadUrl(url)
    }

    private fun showMessage(text: String) {
        progress.visibility = View.GONE
        message.text = text
        message.visibility = View.VISIBLE
    }

    /** Ask once to be exempt from battery optimizations so the connection stays up. */
    @SuppressLint("BatteryLife")
    private fun askBatteryOnce() {
        val prefs = getSharedPreferences(MeshApp.PREFS, MODE_PRIVATE)
        if (prefs.getBoolean("asked_battery", false)) return
        prefs.edit().putBoolean("asked_battery", true).apply()
        val pm = getSystemService(POWER_SERVICE) as PowerManager
        if (!pm.isIgnoringBatteryOptimizations(packageName)) {
            try {
                startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
            } catch (_: Exception) { }
        }
    }

    /** Decodes RFC 5987 percent-encoded UTF-8 without turning '+' into spaces. */
    private fun percentDecodeUtf8(raw: String): String {
        val out = ByteArrayOutputStream(raw.length)
        var i = 0
        while (i < raw.length) {
            val ch = raw[i]
            if (ch == '%' && i + 2 < raw.length) {
                val hi = raw[i + 1].digitToIntOrNull(16)
                val lo = raw[i + 2].digitToIntOrNull(16)
                if (hi != null && lo != null) {
                    out.write((hi shl 4) or lo)
                    i += 3
                    continue
                }
            }
            val bytes = ch.toString().toByteArray(Charsets.UTF_8)
            out.write(bytes)
            i++
        }
        return out.toString(Charsets.UTF_8.name())
    }

    private fun sanitizeFileName(raw: String): String {
        val leaf = raw.replace('\\', '/').substringAfterLast('/')
        val cleaned = leaf.map { ch ->
            if (ch.code < 0x20 || ch in "/\\:*?\"<>|") '_' else ch
        }.joinToString("").trim().trimEnd('.')
        return if (cleaned.isEmpty() || cleaned == "." || cleaned == "..") "" else cleaned
    }

    private fun parseDownloadFileName(url: String, contentDisposition: String?, mimetype: String?): String {
        if (!contentDisposition.isNullOrBlank()) {
            RFC5987_FILENAME.find(contentDisposition)?.groupValues?.getOrNull(1)?.let { encoded ->
                val decoded = sanitizeFileName(percentDecodeUtf8(encoded.trim()))
                if (decoded.isNotEmpty()) return decoded
            }
            PLAIN_FILENAME.find(contentDisposition)?.let { match ->
                val raw = match.groupValues[1].ifEmpty { match.groupValues[2] }.trim()
                val cleaned = sanitizeFileName(raw)
                if (cleaned.isNotEmpty()) return cleaned
            }
        }
        val guessed = sanitizeFileName(URLUtil.guessFileName(url, contentDisposition, mimetype))
        return guessed.ifEmpty { "download" }
    }

    /** Copies a file served by the local core into the public Downloads folder. */
    private fun saveDownload(url: String, contentDisposition: String?, mimetype: String?) {
        val cookie = CookieManager.getInstance().getCookie(url)
        val name = parseDownloadFileName(url, contentDisposition, mimetype)
        Thread {
            try {
                val conn = URL(url).openConnection() as HttpURLConnection
                if (cookie != null) conn.setRequestProperty("Cookie", cookie)
                conn.inputStream.use { input ->
                    if (Build.VERSION.SDK_INT >= 29) {
                        val values = ContentValues().apply {
                            put(MediaStore.Downloads.DISPLAY_NAME, name)
                            put(MediaStore.Downloads.MIME_TYPE, mimetype ?: "application/octet-stream")
                            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Meshport")
                        }
                        val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                            ?: throw IllegalStateException("MediaStore insert failed")
                        contentResolver.openOutputStream(uri)!!.use { input.copyTo(it) }
                    } else {
                        val dir = File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "Meshport").apply { mkdirs() }
                        FileOutputStream(File(dir, name)).use { input.copyTo(it) }
                    }
                }
                runOnUiThread { Toast.makeText(this, getString(R.string.saved_to, name), Toast.LENGTH_LONG).show() }
            } catch (e: Exception) {
                runOnUiThread { Toast.makeText(this, getString(R.string.save_failed, e.message ?: e.toString()), Toast.LENGTH_LONG).show() }
            }
        }.start()
    }

    companion object {
        @Volatile var visible = false
        private val BG_HEX_REGEX = Regex("^#[0-9a-fA-F]{6}$")
        private val RFC5987_FILENAME = Regex("""filename\*\s*=\s*utf-8'[^']*'([^;\r\n]+)""", RegexOption.IGNORE_CASE)
        private val PLAIN_FILENAME = Regex("""filename\s*=\s*(?:"([^"\r\n]+)"|([^;\r\n]+))""", RegexOption.IGNORE_CASE)
    }
}
