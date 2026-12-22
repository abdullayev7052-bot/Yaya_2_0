package uz.yaya2.sound

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

// The sounds of the push messages (Yaya Agent, 2026-12-22). The leader uploads mp3s in the panel:
// a general one and, if wanted, one for any kind of message. The app downloads each and makes a
// notification channel that plays it. A channel's sound never changes, so every sound has its own
// channel ("yaya-<hash>"); the ones no longer used are removed by prune().
class YayaSoundModule : Module() {
  private val ctx: Context get() = appContext.reactContext ?: throw IllegalStateException("No context")
  private val dir = Environment.DIRECTORY_NOTIFICATIONS + "/Yaya Agent/"

  override fun definition() = ModuleDefinition {
    Name("YayaSound")

    Function("has") { channelId: String ->
      if (Build.VERSION.SDK_INT < 26) return@Function true
      manager().getNotificationChannel(channelId) != null
    }

    AsyncFunction("install") { channelId: String, name: String, url: String, auth: String ->
      val bytes = download(url, auth)
      val uri = save(channelId, bytes)
      if (Build.VERSION.SDK_INT >= 26) {
        val nm = manager()
        nm.deleteNotificationChannel(channelId)
        val ch = NotificationChannel(channelId, name, NotificationManager.IMPORTANCE_HIGH)
        ch.setSound(uri, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
        ch.enableVibration(true)
        ch.vibrationPattern = longArrayOf(0, 250, 150, 250)
        nm.createNotificationChannel(ch)
      }
      true
    }

    // the channels (and their sound files) of sounds the panel no longer has
    Function("prune") { keep: List<String> ->
      if (Build.VERSION.SDK_INT >= 26) {
        val nm = manager()
        nm.notificationChannels.filter { it.id.startsWith("yaya-") && it.id !in keep }.forEach { nm.deleteNotificationChannel(it.id) }
      }
      val names = keep.map { "$it.mp3" }
      try {
        if (Build.VERSION.SDK_INT >= 29) {
          val r = ctx.contentResolver
          val col = MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
          r.query(col, arrayOf(MediaStore.Audio.Media._ID, MediaStore.Audio.Media.DISPLAY_NAME), "${MediaStore.Audio.Media.RELATIVE_PATH} = ?", arrayOf(dir), null)?.use { c ->
            while (c.moveToNext()) {
              if (c.getString(1) !in names) r.delete(Uri.withAppendedPath(col, c.getLong(0).toString()), null, null)
            }
          }
        } else {
          File(ctx.filesDir, "yaya-sounds").listFiles()?.filter { it.name !in names }?.forEach { it.delete() }
        }
      } catch (e: Exception) { /* a file of an earlier install: left */ }
      true
    }
  }

  private fun manager() = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  private fun download(url: String, auth: String): ByteArray {
    val c = URL(url).openConnection() as HttpURLConnection
    c.connectTimeout = 15000
    c.readTimeout = 30000
    c.setRequestProperty("Authorization", auth)
    try {
      if (c.responseCode != 200) throw IllegalStateException("Sound: HTTP ${c.responseCode}")
      return c.inputStream.use { it.readBytes() }
    } finally {
      c.disconnect()
    }
  }

  private fun save(channelId: String, bytes: ByteArray): Uri {
    val name = "$channelId.mp3"
    if (Build.VERSION.SDK_INT >= 29) {
      // the system plays sounds of MediaStore; an older copy of the same sound is replaced
      val r = ctx.contentResolver
      val col = MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
      try { r.delete(col, "${MediaStore.Audio.Media.RELATIVE_PATH} = ? AND ${MediaStore.Audio.Media.DISPLAY_NAME} = ?", arrayOf(dir, name)) } catch (e: Exception) { /* not ours: left */ }
      val v = ContentValues().apply {
        put(MediaStore.Audio.Media.DISPLAY_NAME, name)
        put(MediaStore.Audio.Media.MIME_TYPE, "audio/mpeg")
        put(MediaStore.Audio.Media.RELATIVE_PATH, dir)
        put(MediaStore.Audio.Media.IS_NOTIFICATION, 1)
        put(MediaStore.Audio.Media.IS_PENDING, 1)
      }
      val uri = r.insert(col, v) ?: throw IllegalStateException("Sound: not saved")
      r.openOutputStream(uri)?.use { it.write(bytes) } ?: throw IllegalStateException("Sound: not written")
      v.clear()
      v.put(MediaStore.Audio.Media.IS_PENDING, 0)
      r.update(uri, v, null, null)
      return uri
    }
    val d = File(ctx.filesDir, "yaya-sounds")
    d.mkdirs()
    val f = File(d, name)
    f.writeBytes(bytes)
    val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.yayasound", f)
    ctx.grantUriPermission("com.android.systemui", uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
    return uri
  }
}
