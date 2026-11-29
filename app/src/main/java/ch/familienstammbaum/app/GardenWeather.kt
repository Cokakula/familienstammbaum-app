package ch.familienstammbaum.app

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Calendar
import java.util.Locale
import kotlin.math.roundToInt

/**
 * Gartenwetter für Erinnerungen: kurz vor dem Anzeigen das aktuelle Wetter holen und einen Satz dazu schreiben.
 * Gleiche Regeln und Grenzwerte wie in der App (f9_wxrate.js). Open-Meteo bekommt nur gerundete Koordinaten.
 */
object GardenWeather {
    data class Day(val d: String, val tn: Double, val tx: Double, val p: Double, val pp: Double, val c: Int)
    private data class Rate(val ok: Boolean, val r: String, val v: String = "", val at: String = "")

    private const val FROST_HARD = -5.0
    private const val FROST_DAY = 1.0
    private const val RAIN = 2.0
    private const val RAIN_PP = 70.0
    private const val HEAT = 30.0
    private const val WET = 4.0
    private const val SOON = 4

    fun fetch(la: Double, lo: Double): List<Day>? {
        val url = String.format(Locale.US,
            "https://api.open-meteo.com/v1/forecast?latitude=%.2f&longitude=%.2f&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max&timezone=auto&forecast_days=4",
            la, lo)
        var con: HttpURLConnection? = null
        return try {
            con = URL(url).openConnection() as HttpURLConnection
            con.connectTimeout = 5000
            con.readTimeout = 5000
            if (con.responseCode != 200) return null
            val j = JSONObject(con.inputStream.bufferedReader().use { it.readText() }).optJSONObject("daily") ?: return null
            val t = j.optJSONArray("time") ?: return null
            val out = ArrayList<Day>()
            for (i in 0 until t.length()) {
                val tn = j.optJSONArray("temperature_2m_min")?.optDouble(i, Double.NaN) ?: Double.NaN
                val tx = j.optJSONArray("temperature_2m_max")?.optDouble(i, Double.NaN) ?: Double.NaN
                if (tn.isNaN() || tx.isNaN()) continue
                out.add(Day(t.optString(i), tn, tx,
                    j.optJSONArray("precipitation_sum")?.optDouble(i, 0.0)?.takeIf { !it.isNaN() } ?: 0.0,
                    j.optJSONArray("precipitation_probability_max")?.optDouble(i, 0.0)?.takeIf { !it.isNaN() } ?: 0.0,
                    j.optJSONArray("weather_code")?.optInt(i, 0) ?: 0))
            }
            out
        } catch (e: Exception) {
            null
        } finally {
            con?.disconnect()
        }
    }

    private fun n(x: Double): String { val r = x.roundToInt(); return if (r < 0) "−${-r}" else "$r" }

    private fun rate(days: List<Day>, i: Int, kind: String): Rate {
        val d = days.getOrNull(i) ?: return Rate(true, "none")
        val rain = d.p >= RAIN || (d.pp >= RAIN_PP && d.p >= 0.5)
        when (kind) {
            "protect" -> {
                for (k in i until minOf(days.size, i + SOON)) if (days[k].tn <= -2) return Rate(true, "frostsoon", n(days[k].tn), days[k].d)
                return Rate(true, "fine")
            }
            "water" -> {
                val wet = d.p + (days.getOrNull(i + 1)?.p ?: 0.0)
                return if (wet >= WET) Rate(false, "wet", "${wet.roundToInt()}") else if (d.tx >= HEAT) Rate(true, "hot", "${d.tx.roundToInt()}") else Rate(true, "fine")
            }
            "plant" -> {
                for (k in i until minOf(days.size, i + 3)) if (days[k].tn < 2) return Rate(false, "frost", n(days[k].tn))
                if (d.tx >= HEAT) return Rate(false, "heat", "${d.tx.roundToInt()}")
                if (d.p >= 10) return Rate(false, "rain", "${d.p.roundToInt()}")
                return Rate(true, "fine")
            }
            "feed" -> {
                if (d.p >= 10) return Rate(false, "rain", "${d.p.roundToInt()}")
                if (d.tx >= HEAT) return Rate(false, "heat", "${d.tx.roundToInt()}")
                if (d.tx <= 4) return Rate(false, "cold", n(d.tx))
                val nx = days.getOrNull(i + 1)
                if ((d.p >= 1 && d.p < 10) || (nx != null && nx.p >= 1 && nx.p < 10)) return Rate(true, "drizzle")
                return Rate(true, "fine")
            }
            "mow" -> return if (d.p >= 1 || d.pp >= 60) Rate(false, "rain", "${d.p.roundToInt()}") else Rate(true, "fine")
            "cut" -> {
                if (d.tx <= FROST_DAY || d.tn <= FROST_HARD) return Rate(false, "frost", n(d.tn))
                if (rain) return Rate(false, "rain", "${d.p.roundToInt()}")
                if (d.tx >= HEAT) return Rate(false, "heat", "${d.tx.roundToInt()}")
                return Rate(true, "fine")
            }
        }
        if (d.p >= 10) return Rate(false, "rain", "${d.p.roundToInt()}")
        if (d.tx <= 0) return Rate(false, "frost", n(d.tn))
        return Rate(true, "fine")
    }

    private fun li(l: String) = when (l) { "sq" -> 1; "en" -> 2; else -> 0 }
    private val dow = arrayOf(arrayOf("So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"), arrayOf("Di", "Hë", "Ma", "Më", "En", "Pr", "Sh"), arrayOf("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"))
    private fun cal(iso: String): Calendar { val p = iso.split("-").map { it.toInt() }; return Calendar.getInstance().apply { clear(); set(p[0], p[1] - 1, p[2]) } }
    private fun dw(iso: String, l: String) = dow[li(l)][cal(iso).get(Calendar.DAY_OF_WEEK) - 1]
    private fun lbl(iso: String, l: String) = "${dw(iso, l)} ${iso.substring(8, 10).toInt()}.${iso.substring(5, 7).toInt()}."
    private fun icon(c: Int) = when {
        c == 0 -> "☀️"; c <= 2 -> "🌤️"; c == 3 -> "☁️"; c == 45 || c == 48 -> "🌫️"; c in 51..57 -> "🌦️"
        c in 61..67 || c in 80..82 -> "🌧️"; c in 71..77 || c == 85 || c == 86 -> "🌨️"; c >= 95 -> "⛈️"; else -> "🌤️"
    }
    private val act = mapOf(
        "cut" to arrayOf("besser nicht schneiden", "shtyje krasitjen", "better not prune"),
        "plant" to arrayOf("besser nicht pflanzen", "shtyje mbjelljen", "better not plant"),
        "water" to arrayOf("nicht giessen", "pa ujitje", "no watering"),
        "feed" to arrayOf("besser nicht düngen", "shtyje plehërimin", "better not feed"),
        "mow" to arrayOf("besser nicht mähen", "shtyje kositjen", "better not mow"),
        "gen" to arrayOf("keine Gartenarbeit", "shtyje punën në kopsht", "no garden work"),
        "protect" to arrayOf("schützen", "mbroji", "protect"))

    private fun say(days: List<Day>, i: Int, kind: String, l: String): String {
        val d = days[i]; val L = li(l); val rt = rate(days, i, kind); val a = (act[kind] ?: act.getValue("gen"))[L]
        val t = "${n(d.tn)}–${n(d.tx)} °C"
        val dry = if (d.p < 0.5) arrayOf("trocken", "thatë", "dry")[L] else if (d.p < RAIN) arrayOf("kaum Regen", "pak shi", "little rain")[L] else arrayOf("nass", "lagësht", "wet")[L]
        return when (rt.r) {
            "frostsoon" -> {
                val td = rt.at == d.d; val nx = days.getOrNull(i + 1)?.d == rt.at
                val w = arrayOf(if (td) "heute" else if (nx) "morgen" else "am ${dw(rt.at, l)}", if (td) "sot" else if (nx) "nesër" else "të ${dw(rt.at, l)}", if (td) "today" else if (nx) "tomorrow" else "on ${dw(rt.at, l)}")[L]
                arrayOf("Frost angekündigt (${rt.v} °C $w): jetzt schützen", "Paralajmërohet ngricë (${rt.v} °C $w): mbroji tani", "Frost forecast (${rt.v} °C $w): protect now")[L]
            }
            "wet" -> arrayOf("Es regnet genug (${rt.v} mm): Giessen nicht nötig", "Bie mjaft shi (${rt.v} mm): s'ka nevojë për ujitje", "Enough rain (${rt.v} mm): no need to water")[L]
            "hot" -> arrayOf("Heiss (${rt.v} °C): am Abend giessen", "Nxehtë (${rt.v} °C): ujit në mbrëmje", "Hot (${rt.v} °C): water in the evening")[L]
            "frost" -> "${arrayOf("Frost", "Ngricë", "Frost")[L]} (${rt.v} °C): $a"
            "rain" -> "${arrayOf("Regen", "Shi", "Rain")[L]} (${rt.v} mm): $a"
            "heat" -> "${arrayOf("Hitze", "Vapë", "Heat")[L]} (${rt.v} °C): $a"
            "cold" -> arrayOf("Zu kalt (${rt.v} °C): Dünger wirkt noch nicht", "Shumë ftohtë (${rt.v} °C): plehu ende s'vepron", "Too cold (${rt.v} °C): feed won't work yet")[L]
            "drizzle" -> arrayOf("Gut zum Düngen: leichter Regen in Sicht, $t", "Mirë për plehërim: shi i lehtë, $t", "Good for feeding: light rain coming, $t")[L]
            else -> arrayOf("Gutes Gartenwetter: $dry, $t", "Mot i mirë për kopsht: $dry, $t", "Good garden weather: $dry, $t")[L]
        }
    }

    /** Satz für heute zu den Arbeiten (oder null, wenn kein Wetter zu bekommen ist) */
    fun line(wx: JSONObject, lang: String): String? {
        val la = wx.optDouble("la", Double.NaN); val lo = wx.optDouble("lo", Double.NaN)
        if (la.isNaN() || lo.isNaN()) return null
        val days = fetch(la, lo) ?: return null
        val c = Calendar.getInstance()
        val iso = String.format(Locale.US, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH))
        val i = days.indexOfFirst { it.d == iso }; if (i < 0) return null
        val ka = wx.optJSONArray("k")
        val kinds = (0 until (ka?.length() ?: 0)).map { ka!!.optString(it) }.distinct()
        val ks = kinds.filter { it != "gen" } + (if (kinds.contains("gen") || kinds.isEmpty()) listOf("gen") else emptyList())
        val k0 = ks.firstOrNull { !rate(days, i, it).ok } ?: ks.first()
        var s = "${icon(days[i].c)} ${say(days, i, k0, lang)}"
        if (!rate(days, i, k0).ok) {
            val to = wx.optString("to", "9999")
            for (b in i + 1 until days.size) {
                if (days[b].d > to) break
                if (rate(days, b, k0).ok) { s += arrayOf(" · nächster guter Tag: ", " · dita e mirë e radhës: ", " · next good day: ")[li(lang)] + lbl(days[b].d, lang); break }
            }
        }
        return s
    }
}
