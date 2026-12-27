package io.meshport.app

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import android.webkit.MimeTypeMap
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import meshcore.Meshcore
import meshcore.Platform
import java.io.File
import java.util.concurrent.atomic.AtomicInteger

/**
 * Foreground service that hosts the Go core (presence, P2P, relay, frpc).
 * The activity only displays the core's local web UI.
 */
class MeshService : Service() {

    private val main = Handler(Looper.getMainLooper())
    private var wakeLock: PowerManager.WakeLock? = null
    private var wakeEpisodeStart = 0L
    private var networkCallbackRegistered = false

    private val notifyNetworkChanged = Runnable {
        if (url == null) return@Runnable
        Thread {
            try {
                Meshcore.networkChanged()
            } catch (e: Throwable) {
                Log.w(TAG, "networkChanged failed", e)
            }
        }.start()
    }

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            scheduleNetworkChanged()
        }

        override fun onLost(network: Network) {
            scheduleNetworkChanged()
        }

        override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
            scheduleNetworkChanged()
        }
    }

    private fun scheduleNetworkChanged() {
        main.removeCallbacks(notifyNetworkChanged)
        main.postDelayed(notifyNetworkChanged, NETWORK_DEBOUNCE_MS)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
        ServiceCompat.startForeground(this, NOTIF_SERVICE, serviceNotification(getString(R.string.starting)), type)
        registerNetworkCallback()
        startCore()
    }

    private fun registerNetworkCallback() {
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            cm.registerDefaultNetworkCallback(networkCallback)
            networkCallbackRegistered = true
        } catch (e: Exception) {
            Log.w(TAG, "registerDefaultNetworkCallback failed", e)
        }
    }

    private fun unregisterNetworkCallback() {
        if (!networkCallbackRegistered) return
        networkCallbackRegistered = false
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            cm.unregisterNetworkCallback(networkCallback)
        } catch (e: Exception) {
            Log.w(TAG, "unregisterNetworkCallback failed", e)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_QUIT) {
            quit()
            return START_NOT_STICKY
        }
        if (url == null && !starting) startCore()
        return START_STICKY
    }

    private fun startCore() {
        starting = true
        Thread {
            try {
                val dl = File(getExternalFilesDir(null) ?: filesDir, "Meshport").apply { mkdirs() }
                val osv = "Android ${Build.VERSION.RELEASE} (${Build.MANUFACTURER} ${Build.MODEL})"
                val ver = packageManager.getPackageInfo(packageName, 0).versionName ?: "dev"
                val u = Meshcore.start(File(filesDir, "core").path, dl.path, osv, ver, platform)
                main.post {
                    url = u
                    starting = false
                    listeners.toList().forEach { it(u, null) }
                    updateNotification()
                }
            } catch (e: Exception) {
                Log.e(TAG, "core start failed", e)
                main.post {
                    starting = false
                    listeners.toList().forEach { it(null, e.message ?: e.toString()) }
                }
            }
        }.start()
        main.postDelayed(statusTicker, 5000)
    }

    private var lastStatus = ""
    private val statusTicker = object : Runnable {
        override fun run() {
            val s = Meshcore.status()
            if (s != lastStatus) {
                lastStatus = s
                updateNotification()
                if (s == "connecting" || s == "reconnecting") {
                    ensureWake()
                } else {
                    releaseWake()
                }
            }
            if (s != "stopped") main.postDelayed(this, 5000)
        }
    }

    private fun statusText(): String = when (Meshcore.status()) {
        "online" -> getString(R.string.status_online, getString(R.string.service_text))
        "connecting", "reconnecting" -> getString(R.string.status_connecting)
        "offline" -> getString(R.string.status_offline)
        "pending" -> getString(R.string.status_pending)
        "setup" -> getString(R.string.status_setup)
        "disabled" -> getString(R.string.status_disabled)
        else -> getString(R.string.starting)
    }

    private fun updateNotification() {
        if (ContextCompat.checkSelfPermission(this, android.Manifest.permission.POST_NOTIFICATIONS) == android.content.pm.PackageManager.PERMISSION_GRANTED || Build.VERSION.SDK_INT < 33) {
            NotificationManagerCompat.from(this).notify(NOTIF_SERVICE, serviceNotification(statusText()))
        }
    }

    private fun serviceNotification(text: String): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val quit = PendingIntent.getService(this, 1, Intent(this, MeshService::class.java).setAction(ACTION_QUIT), PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, MeshApp.CHANNEL_SERVICE)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(text)
            .setOngoing(true)
            .setContentIntent(open)
            .addAction(0, getString(R.string.action_quit), quit)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .build()
    }

    private val wakeRenew = object : Runnable {
        override fun run() {
            val s = Meshcore.status()
            if (s != "connecting" && s != "reconnecting") {
                releaseWake()
                return
            }
            renewWake()
        }
    }

    private fun ensureWake() {
        if (wakeEpisodeStart == 0L) {
            wakeEpisodeStart = SystemClock.elapsedRealtime()
        }
        renewWake()
    }

    private fun renewWake() {
        val elapsed = SystemClock.elapsedRealtime() - wakeEpisodeStart
        val remaining = WAKE_MAX_MS - elapsed
        if (remaining <= 0L) {
            releaseWake()
            return
        }
        val leaseMs = minOf(WAKE_HOLD_MS, remaining)
        val wl = wakeLock ?: (getSystemService(Context.POWER_SERVICE) as PowerManager)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "meshport:core").apply {
                setReferenceCounted(false)
            }.also { wakeLock = it }
        wl.acquire(leaseMs)
        main.removeCallbacks(wakeRenew)
        if (remaining > WAKE_RENEW_MS) {
            main.postDelayed(wakeRenew, WAKE_RENEW_MS)
        }
    }

    private fun releaseWake() {
        main.removeCallbacks(wakeRenew)
        wakeEpisodeStart = 0L
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
    }

    private fun quit() {
        main.removeCallbacks(statusTicker)
        main.removeCallbacks(notifyNetworkChanged)
        unregisterNetworkCallback()
        Thread { Meshcore.stop() }.start()
        url = null
        releaseWake()
        listeners.toList().forEach { it(null, "quit") }
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        main.removeCallbacks(statusTicker)
        main.removeCallbacks(notifyNetworkChanged)
        unregisterNetworkCallback()
        releaseWake()
        super.onDestroy()
    }

    /** Callbacks from the Go core. */
    private val platform = object : Platform {
        override fun show(title: String, body: String) {
            if (MainActivity.visible) return
            if (Build.VERSION.SDK_INT >= 33 &&
                ContextCompat.checkSelfPermission(this@MeshService, android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED
            ) return
            val open = PendingIntent.getActivity(this@MeshService, 2, Intent(this@MeshService, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
            val n = NotificationCompat.Builder(this@MeshService, MeshApp.CHANNEL_MESSAGES)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setContentIntent(open)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .build()
            NotificationManagerCompat.from(this@MeshService).notify(nextId.incrementAndGet(), n)
        }

        override fun setAutostart(on: Boolean) {
            getSharedPreferences(MeshApp.PREFS, MODE_PRIVATE).edit().putBoolean(MeshApp.PREF_AUTOSTART, on).apply()
        }

        override fun openFile(path: String) {
            main.post {
                try {
                    val f = File(path)
                    val uri: Uri = FileProvider.getUriForFile(this@MeshService, "$packageName.files", f)
                    val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(f.extension.lowercase()) ?: "*/*"
                    val i = Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                    startActivity(Intent.createChooser(i, f.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                } catch (e: Exception) {
                    Log.w(TAG, "open file failed", e)
                    Toast.makeText(
                        this@MeshService,
                        getString(R.string.open_file_failed, e.message ?: e.toString()),
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
        }
    }

    companion object {
        private const val TAG = "MeshService"
        private const val NOTIF_SERVICE = 1
        private const val NETWORK_DEBOUNCE_MS = 1000L
        private const val WAKE_HOLD_MS = 2 * 60 * 1000L
        private const val WAKE_RENEW_MS = 90 * 1000L
        private const val WAKE_MAX_MS = 10 * 60 * 1000L
        const val ACTION_QUIT = "io.meshport.app.QUIT"
        private val nextId = AtomicInteger(100)

        @Volatile var url: String? = null
        @Volatile private var starting = false

        /** (url, error) — called on the main thread. */
        val listeners = mutableListOf<(String?, String?) -> Unit>()

        fun start(ctx: Context) {
            ContextCompat.startForegroundService(ctx, Intent(ctx, MeshService::class.java))
        }
    }
}
