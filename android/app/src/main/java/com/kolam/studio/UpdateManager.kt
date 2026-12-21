package com.kolam.studio

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.LayoutInflater
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Checks GitHub Releases for a newer APK, pops up while the app is open,
 * downloads it with a progress dialog and launches the installer.
 */
class UpdateManager(private val activity: MainActivity) {

    companion object {
        private const val OWNER = "Madhan-codar"
        private const val REPO = "KOLAM"
        private const val API_URL = BuildConfig.UPDATE_API_URL
        private const val CHECK_INTERVAL_MS = 15 * 60 * 1000L
    }

    data class ReleaseInfo(val version: String, val apkUrl: String, val notes: String, val size: Long)

    private val handler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor()
    private val promptedVersions = mutableSetOf<String>()

    private var updateDialog: AlertDialog? = null
    private var progressDialog: AlertDialog? = null
    private var progressBar: ProgressBar? = null
    private var progressText: TextView? = null
    private var downloading = false
    private var pendingInstall: File? = null

    @Volatile
    private var checkInFlight = false

    private val periodicCheck = object : Runnable {
        override fun run() {
            checkForUpdates(manual = false)
            handler.postDelayed(this, CHECK_INTERVAL_MS)
        }
    }

    fun onResume() {
        handler.removeCallbacks(periodicCheck)
        handler.post(periodicCheck)
        // Retry a pending install after the user granted install permission.
        pendingInstall?.let { file ->
            if (canInstallPackages()) installApk(file)
        }
    }

    /** Manual check, triggered from the header button in the web app. */
    fun checkNow() {
        android.util.Log.d("KolamUpdate", "Manual update check requested")
        checkForUpdates(manual = true)
    }

    fun onPause() {
        handler.removeCallbacks(periodicCheck)
    }

    fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        executor.shutdownNow()
    }

    private fun checkForUpdates(manual: Boolean) {
        if (checkInFlight) return
        checkInFlight = true
        executor.execute {
            val result = runCatching { fetchLatestRelease() }
            activity.runOnUiThread {
                checkInFlight = false
                var found = false
                result.onSuccess { release ->
                    if (release != null && isNewer(release.version, BuildConfig.VERSION_NAME)) {
                        found = true
                        showUpdateDialog(release)
                    } else if (manual) {
                        Toast.makeText(activity, R.string.update_none, Toast.LENGTH_SHORT).show()
                    }
                }.onFailure {
                    if (manual) {
                        Toast.makeText(activity, R.string.update_check_failed, Toast.LENGTH_SHORT).show()
                    }
                }
                activity.onUpdateCheckFinished(found)
            }
        }
    }

    private fun fetchLatestRelease(): ReleaseInfo? {
        val connection = openConnection(API_URL)
        try {
            val code = connection.responseCode
            if (code == 404) return null // no releases published yet
            if (code != 200) throw IOException("HTTP $code")
            val body = connection.inputStream.bufferedReader().use { it.readText() }
            val json = JSONObject(body)
            val version = json.optString("tag_name").trim().removePrefix("v").removePrefix("V")
            val assets = json.optJSONArray("assets") ?: return null
            for (i in 0 until assets.length()) {
                val asset = assets.getJSONObject(i)
                if (asset.optString("name").endsWith(".apk", ignoreCase = true)) {
                    val url = asset.optString("browser_download_url")
                    if (version.isEmpty() || url.isEmpty()) return null
                    return ReleaseInfo(version, url, json.optString("body"), asset.optLong("size"))
                }
            }
            return null
        } finally {
            connection.disconnect()
        }
    }

    private fun isNewer(remote: String, current: String): Boolean {
        fun parts(value: String) = value.trim().removePrefix("v")
            .substringBefore("-")
            .split(".")
            .map { it.toIntOrNull() ?: 0 }
        val a = parts(remote)
        val b = parts(current)
        for (i in 0 until maxOf(a.size, b.size)) {
            val x = a.getOrElse(i) { 0 }
            val y = b.getOrElse(i) { 0 }
            if (x != y) return x > y
        }
        return false
    }

    private fun showUpdateDialog(release: ReleaseInfo) {
        if (release.version in promptedVersions) return
        if (updateDialog?.isShowing == true) return
        promptedVersions.add(release.version)

        val notes = release.notes.trim().take(600)
            .ifBlank { activity.getString(R.string.update_default_notes) }

        updateDialog = AlertDialog.Builder(activity)
            .setTitle(activity.getString(R.string.update_available_title, release.version))
            .setMessage(notes)
            .setPositiveButton(R.string.update_now, null)
            .setNegativeButton(R.string.update_later, null)
            .create()

        updateDialog?.setOnShowListener {
            updateDialog?.getButton(AlertDialog.BUTTON_POSITIVE)?.setOnClickListener {
                updateDialog?.dismiss()
                startDownload(release)
            }
        }
        updateDialog?.show()
    }

    private fun startDownload(release: ReleaseInfo) {
        if (downloading) return
        downloading = true

        val view = LayoutInflater.from(activity).inflate(R.layout.dialog_progress, null)
        progressBar = view.findViewById(R.id.progressBar)
        progressText = view.findViewById(R.id.progressText)
        progressText?.text = activity.getString(R.string.update_starting)

        progressDialog = AlertDialog.Builder(activity)
            .setTitle(activity.getString(R.string.update_downloading_title, release.version))
            .setView(view)
            .setCancelable(false)
            .create()
        progressDialog?.show()

        executor.execute {
            val apk = File(activity.cacheDir, "updates/kolam-${release.version}.apk")
            val result = runCatching {
                apk.parentFile?.mkdirs()
                downloadToFile(release.apkUrl, apk) { percent ->
                    activity.runOnUiThread {
                        progressBar?.progress = percent
                        progressText?.text = "$percent%"
                    }
                }
            }
            activity.runOnUiThread {
                progressDialog?.dismiss()
                progressDialog = null
                progressBar = null
                progressText = null
                downloading = false

                result.onSuccess {
                    pendingInstall = apk
                    if (canInstallPackages()) {
                        installApk(apk)
                    } else {
                        requestInstallPermission()
                    }
                }.onFailure {
                    apk.delete()
                    Toast.makeText(activity, R.string.update_download_failed, Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun downloadToFile(url: String, target: File, onProgress: (Int) -> Unit) {
        var currentUrl = url
        var redirects = 0
        while (true) {
            val connection = openConnection(currentUrl)
            connection.instanceFollowRedirects = false
            try {
                val code = connection.responseCode
                if (code in 300..399) {
                    val location = connection.getHeaderField("Location")
                        ?: throw IOException("Redirect without location")
                    currentUrl = location
                    if (++redirects > 5) throw IOException("Too many redirects")
                    continue
                }
                if (code != 200) throw IOException("HTTP $code")

                val total = connection.contentLengthLong.takeIf { it > 0 } ?: 0L
                connection.inputStream.use { input ->
                    FileOutputStream(target).use { output ->
                        val buffer = ByteArray(64 * 1024)
                        var done = 0L
                        var lastPercent = -1
                        while (true) {
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                            done += read
                            if (total > 0) {
                                val percent = ((done * 100) / total).toInt().coerceIn(0, 100)
                                if (percent != lastPercent) {
                                    lastPercent = percent
                                    onProgress(percent)
                                }
                            }
                        }
                    }
                }
                return
            } finally {
                connection.disconnect()
            }
        }
    }

    private fun canInstallPackages(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.O || activity.packageManager.canRequestPackageInstalls()

    private fun requestInstallPermission() {
        Toast.makeText(activity, R.string.update_allow_install, Toast.LENGTH_LONG).show()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                activity.startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${activity.packageName}")
                    )
                )
            } catch (_: Exception) {
                // Settings screen unavailable on this device
            }
        }
    }

    private fun installApk(file: File) {
        pendingInstall = null
        try {
            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
        } catch (_: Exception) {
            Toast.makeText(activity, R.string.update_install_failed, Toast.LENGTH_LONG).show()
        }
    }

    private fun openConnection(url: String): HttpURLConnection =
        (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 10000
            readTimeout = 20000
            setRequestProperty("Accept", "application/vnd.github+json")
            setRequestProperty("User-Agent", "KolamStudio-Android")
        }
}
