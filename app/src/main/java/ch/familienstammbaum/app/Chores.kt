package ch.familienstammbaum.app

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Haus und Garten: Erinnerungen an Abfuhr und Gartenpflege.
 * Die Oberfläche übergibt die Termine der nächsten Wochen (Titel, Text, Zeit), verschlüsselt auf dem Handy abgelegt.
 * WorkManager weckt die App zur nächsten Zeit, auch wenn sie geschlossen ist oder das Handy neu gestartet wurde.
 */
object Chores {
    private const val CHANNEL = "haus"
    private const val WORK = "haus-erinnerung"
    private const val KEEP = 36 * 3600_000L
    private const val LATE = 3 * 3600_000L

    private fun sp(c: Context) = c.getSharedPreferences("stammbaum", Context.MODE_PRIVATE)

    fun save(c: Context, json: String) {
        Vault.seal(json)?.let { sp(c).edit().putString("chores", it).apply() }
        schedule(c)
    }

    fun clear(c: Context) {
        sp(c).edit().remove("chores").remove("choresShown").apply()
        WorkManager.getInstance(c).cancelUniqueWork(WORK)
    }

    private fun data(c: Context): JSONObject? {
        val raw = sp(c).getString("chores", null) ?: return null
        val text = Vault.open(raw) ?: return null
        return try { JSONObject(text) } catch (e: Exception) { null }
    }

    private fun shown(c: Context): MutableSet<String> {
        val s = sp(c).getStringSet("choresShown", null) ?: return mutableSetOf()
        return s.toMutableSet()
    }

    private fun key(o: JSONObject): String = o.optString("id") + "@" + o.optLong("at", 0L)

    /** Plant das Wecken für die nächste noch nicht gezeigte Erinnerung */
    fun schedule(c: Context) {
        val wm = WorkManager.getInstance(c)
        val items = data(c)?.optJSONArray("items") ?: JSONArray()
        val done = shown(c)
        val now = System.currentTimeMillis()
        var next = Long.MAX_VALUE
        for (i in 0 until items.length()) {
            val o = items.optJSONObject(i) ?: continue
            val at = o.optLong("at", 0L)
            if (at > now - LATE && !done.contains(key(o)) && at < next) next = at
        }
        if (next == Long.MAX_VALUE) {
            wm.cancelUniqueWork(WORK)
            return
        }
        val delay = if (next > now) next - now else 0L
        val request = OneTimeWorkRequestBuilder<ChoreWorker>()
            .setInitialDelay(delay, TimeUnit.MILLISECONDS)
            .build()
        wm.enqueueUniqueWork(WORK, ExistingWorkPolicy.REPLACE, request)
    }

    /** Zeigt alle fälligen Erinnerungen (höchstens 3 Stunden zu spät) und plant die nächste */
    fun fire(c: Context) {
        val d = data(c)
        val items = d?.optJSONArray("items")
        if (d == null || items == null) {
            schedule(c)
            return
        }
        val done = shown(c)
        val now = System.currentTimeMillis()
        val keep = mutableSetOf<String>()
        val channelName = d.optString("cn", "Haus und Garten")
        for (i in 0 until items.length()) {
            val o = items.optJSONObject(i) ?: continue
            val at = o.optLong("at", 0L)
            val k = key(o)
            if (at < now - KEEP) continue
            if (done.contains(k)) { keep.add(k); continue }
            if (at > now + 60_000L) continue
            if (at > now - LATE) post(c, channelName, o)
            keep.add(k)
        }
        sp(c).edit().putStringSet("choresShown", keep).apply()
        schedule(c)
    }

    @SuppressLint("MissingPermission")
    private fun post(c: Context, channelName: String, o: JSONObject): Boolean {
        if (!Birthdays.canNotify(c)) return false
        val nm = c.getSystemService(NotificationManager::class.java)
        if (nm != null && nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL, channelName, NotificationManager.IMPORTANCE_DEFAULT))
        }
        val title = o.optString("t")
        var text = o.optString("b")
        /* Gartenarbeit: aktuelles Wetter dazuschreiben (ersetzt die Zeile, die beim letzten Öffnen der App berechnet wurde) */
        val wx = o.optJSONObject("wx")
        if (wx != null) {
            GardenWeather.line(wx, wx.optString("l", "de"))?.let { fresh ->
                val wl = wx.optString("wl")
                text = (text.split("\n").filter { it.isNotEmpty() && it != wl } + fresh).joinToString("\n")
            }
        }
        val code = (o.optString("id").hashCode() and 0x0FFFFFFF) or 0x40000000
        val open = Intent(c, MainActivity::class.java).apply {
            putExtra(MainActivity.EXTRA_GO, "haus")
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val n = NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(PendingIntent.getActivity(c, code, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setColor(ContextCompat.getColor(c, R.color.accent))
            .build()
        return try {
            NotificationManagerCompat.from(c).notify(code, n)
            true
        } catch (e: SecurityException) {
            false
        }
    }
}

/** Läuft zur Zeit der nächsten Erinnerung, auch wenn die App geschlossen ist */
class ChoreWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        Chores.fire(applicationContext)
        return Result.success()
    }
}
