package com.kolam.studio

import android.content.ContentValues
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import android.widget.Toast
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream

/**
 * Exposed to the web app as `window.AndroidBridge`.
 * Blob downloads in a WebView do not work, so the web app streams exported
 * files here in base64 chunks and they are written to the Downloads folder.
 */
class DownloadBridge(private val activity: MainActivity) {

    private var stream: OutputStream? = null
    private var uri: Uri? = null
    private var legacyFile: File? = null
    private var name: String = "kolam-export"

    @JavascriptInterface
    fun startFile(fileName: String, mimeType: String) {
        abortFile()
        name = fileName.ifBlank { "kolam-export" }
        val mime = mimeType.ifBlank { "application/octet-stream" }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                put(MediaStore.MediaColumns.MIME_TYPE, mime)
                put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
            val contentUri = activity.contentResolver
                .insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("Could not create a download entry")
            uri = contentUri
            stream = activity.contentResolver.openOutputStream(contentUri)
        } else {
            val dir = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: activity.filesDir
            if (!dir.exists()) dir.mkdirs()
            val file = File(dir, name)
            legacyFile = file
            stream = FileOutputStream(file)
        }
    }

    @JavascriptInterface
    fun appendChunk(base64: String) {
        val output = stream ?: return
        output.write(Base64.decode(base64, Base64.DEFAULT))
    }

    @JavascriptInterface
    fun finishFile(): String {
        try {
            stream?.flush()
            stream?.close()
        } catch (_: Exception) {
        }
        stream = null

        val contentUri = uri
        val file = legacyFile
        uri = null
        legacyFile = null

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && contentUri != null) {
            val values = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
            activity.contentResolver.update(contentUri, values, null, null)
        }

        activity.runOnUiThread {
            Toast.makeText(
                activity,
                activity.getString(R.string.saved_download, name),
                Toast.LENGTH_LONG
            ).show()
        }
        return contentUri?.toString() ?: file?.absolutePath ?: ""
    }

    @JavascriptInterface
    fun abortFile() {
        try {
            stream?.close()
        } catch (_: Exception) {
        }
        stream = null
        uri?.let { activity.contentResolver.delete(it, null, null) }
        uri = null
        legacyFile?.delete()
        legacyFile = null
    }

    /** Header "check for update" button in the web app. */
    @JavascriptInterface
    fun checkForUpdates() {
        activity.runOnUiThread { activity.checkForUpdates() }
    }

    @JavascriptInterface
    fun getVersion(): String = BuildConfig.VERSION_NAME
}
