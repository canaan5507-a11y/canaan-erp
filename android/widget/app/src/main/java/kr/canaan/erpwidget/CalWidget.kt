package kr.canaan.erpwidget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale
import kotlin.concurrent.thread

/** 공유달력 위젯 공통 (월간·주간). 위젯마다 회사·보는 달(주)을 따로 기억. */
abstract class CalWidget(private val mode: Int) : AppWidgetProvider() { // 0 한 달, 1 이번 주, 2 어제·오늘·내일
    private val month = mode == 0
    private val three = mode == 2
    companion object {
        val SITES = listOf("전체", "세원", "대한전선", "삼우1공장", "삼우2공장", "충주", "석문")
        val SHORT = mapOf("전체" to "전체", "세원" to "세원", "대한전선" to "대한", "삼우1공장" to "삼우1", "삼우2공장" to "삼우2", "충주" to "충주", "석문" to "석문")
        const val A_PREV = "kr.canaan.erpwidget.CAL_PREV"; const val A_NEXT = "kr.canaan.erpwidget.CAL_NEXT"
        const val A_SITE = "kr.canaan.erpwidget.CAL_SITE"; const val A_REF = "kr.canaan.erpwidget.CAL_REF"; const val A_NOW = "kr.canaan.erpwidget.CAL_NOW"
        val KST: ZoneId = ZoneId.of("Asia/Seoul")
        fun color(k: String): Int = Color.parseColor(when {
            k == "연차" -> "#16A34A"; k.contains("반차") -> "#F59E0B"; k == "결근" -> "#EF4444"; k == "입사" -> "#7C3AED"
            k == "퇴사" -> "#64748B"; k == "특근" || k == "조출" || k == "잔업" -> "#0EA5E9"; k == "기타" -> "#475569"; else -> "#2563EB" })
        /** 보이는 순서 (사용자 12-17): 기타 → 퇴사 → 입사 → 연차(반차) → 특근(조출·잔업) → 나머지 */
        fun rank(k: String): Int = when {
            k == "기타" -> 0; k == "퇴사" -> 1; k == "입사" -> 2; k == "연차" || k.contains("반차") -> 3
            k == "특근" || k == "조출" || k == "잔업" -> 4; else -> 5 }
        /** 모든 달력 위젯 새로 받기 (15분 알람에서 부름) */
        fun refreshAll(c: Context) {
            for (cls in listOf(MonthWidget::class.java, WeekWidget::class.java, DayWidget::class.java)) {
                val ids = AppWidgetManager.getInstance(c).getAppWidgetIds(ComponentName(c, cls))
                if (ids.isNotEmpty()) c.sendBroadcast(Intent(c, cls).setAction(A_REF).putExtra("all", true))
            }
        }
    }
    private fun p(c: Context) = c.getSharedPreferences("cal", Context.MODE_PRIVATE)
    private fun site(c: Context, id: Int) = p(c).getString("site_$id", "전체")!!
    private fun off(c: Context, id: Int) = p(c).getInt("off_$id", 0)

    /** 보는 기간 */
    private fun range(c: Context, id: Int): Pair<LocalDate, LocalDate> {
        val today = LocalDate.now(KST)
        return if (month) {
            val first = today.withDayOfMonth(1).plusMonths(off(c, id).toLong())
            // v235: 일요일부터 토요일까지 (일요일 맨 앞, 조금 좁게)
            val start = first.minusDays((first.dayOfWeek.value % 7).toLong())
            Pair(start, start.plusDays(41))
        } else if (three) { val d = days3(c, id); Pair(d.first(), d.last()) } else {
            val mon = today.minusDays((today.dayOfWeek.value % 7).toLong()).plusWeeks(off(c, id).toLong()) // 일요일부터
            Pair(mon, mon.plusDays(6)) // 일~토
        }
    }

    /** 3일 위젯: 전날·그날·다음날. ‹ › 는 하루씩 */
    private fun step(d: LocalDate, n: Int): LocalDate = d.plusDays(n.toLong())
    private fun days3(c: Context, id: Int): List<LocalDate> { val mid = step(LocalDate.now(KST), off(c, id)); return listOf(step(mid, -1), mid, step(mid, 1)) }

    // v235: 달력 자료는 설정 저장소가 아니라 파일로 (대한전선처럼 일정 많으면 설정 저장소가 커져 휴대폰이 버벅임)
    private fun cf(c: Context, id: Int, a: LocalDate) = java.io.File(c.cacheDir, "cal_${id}_$a.json")
    private fun readCache(c: Context, id: Int, a: LocalDate): String? = runCatching { cf(c, id, a).takeIf { it.exists() }?.readText() }.getOrNull()
    private fun writeCache(c: Context, id: Int, a: LocalDate, txt: String) = runCatching {
        cf(c, id, a).writeText(txt)
        // 위젯마다 최근 8개만 남김
        c.cacheDir.listFiles { f -> f.name.startsWith("cal_${id}_") }?.sortedByDescending { it.lastModified() }?.drop(8)?.forEach { it.delete() }
    }
    /** 옛 버전이 설정 저장소에 넣어 둔 큰 자료 지우기 (한 번) */
    private fun cleanOld(c: Context) {
        val pr = p(c); val old = pr.all.keys.filter { it.startsWith("keep_") || it.startsWith("data_") }
        if (old.isNotEmpty()) { val e = pr.edit(); old.forEach { e.remove(it) }; e.apply() }
    }

    /** 받은 게 화면에 보이던 것과 달라졌으면 true */
    private fun load(c: Context, id: Int): Boolean {
        val (a, b) = range(c, id)
        val before = (readCache(c, id, a) ?: "") + "|" + p(c).getString("err_$id", "")
        try {
            val o = Api.authed(c, "/api/widget/cal", JSONObject().put("from", a.toString()).put("to", b.toString()).put("site", "전체")) // 회사는 휴대폰에서 거름 → 회사 바꿀 때 기다림 없음
            o.put("from", a.toString())
            // 받은 기간·회사별로 따로 보관 → 인터넷이 끊겨도 마지막으로 받은 달력을 보여 줌
            val txt = o.toString()
            if (txt != readCache(c, id, a)) writeCache(c, id, a, txt)
            p(c).edit().remove("err_$id").apply()
        } catch (e: Exception) {
            p(c).edit().putString("err_$id", Api.friendly(e)).apply()
            if (Api.isNet(e)) NetJob.later(c) // 인터넷이 다시 되면 알아서 새로 받기
        }
        return before != (readCache(c, id, a) ?: "") + "|" + p(c).getString("err_$id", "")
    }

    private fun pi(c: Context, id: Int, act: String, n: Int) = PendingIntent.getBroadcast(c, id * 20 + n + mode * 5,
        Intent(c, this::class.java).setAction(act).addFlags(Intent.FLAG_RECEIVER_FOREGROUND).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    private fun draw(c: Context, id: Int, busy: Boolean = false) {
        val v = RemoteViews(c.packageName, when (mode) { 0 -> R.layout.widget_month; 1 -> R.layout.widget_week; else -> R.layout.widget_days })
        val pre = if (month) "m" else "w"
        fun vid(n: String) = c.resources.getIdentifier(n, "id", c.packageName)
        val (a, b) = range(c, id)
        val today = LocalDate.now(KST)
        val s = site(c, id)
        val raw = readCache(c, id, a)?.let { runCatching { JSONObject(it) }.getOrNull() }
        val data = raw?.takeIf { it.optString("from") == a.toString() }
        val locked = raw?.optBoolean("locked") == true
        val siteShown = if (locked) raw!!.optString("site") else s
        // 날짜별 일정
        val byDay = HashMap<String, MutableList<Pair<String, String>>>()
        data?.optJSONArray("ev")?.let { arr -> for (i in 0 until arr.length()) { val e = arr.getJSONObject(i)
            val es = e.optString("s")
            if (siteShown != "전체" && es.isNotEmpty() && es != "전체" && es != siteShown) continue
            val t = if (siteShown == "전체" && e.optString("s").isNotEmpty() && e.optString("s") != "전체" && !month) "[${SHORT[e.optString("s")] ?: e.optString("s")}] ${e.optString("t")}" else e.optString("t")
            byDay.getOrPut(e.optString("d")) { mutableListOf() }.add(Pair(t, e.optString("k"))) } }
        byDay.values.forEach { l -> l.sortBy { rank(it.second) } } // 순서대로 (같은 종류는 받은 순서 그대로)
        v.setTextViewText(vid("${pre}Title"), if (month) { val m = today.withDayOfMonth(1).plusMonths(off(c, id).toLong()); "${if (m.year != today.year) "${m.year}년 " else ""}${m.monthValue}월 공유달력" }
            else if (three) { if (off(c, id) == 0) "어제 · 오늘 · 내일" else "${a.monthValue}/${a.dayOfMonth} ~ ${b.monthValue}/${b.dayOfMonth}" }
            else "${if (off(c, id) == 0) "이번 주" else if (off(c, id) == 1) "다음 주" else if (off(c, id) == -1) "지난주" else "주간"} · ${a.monthValue}/${a.dayOfMonth}~${b.monthValue}/${b.dayOfMonth}")
        v.setTextViewText(vid("${pre}Site"), (SHORT[siteShown] ?: siteShown) + if (locked) "" else " ▾")
        if (!locked) v.setOnClickPendingIntent(vid("${pre}Site"), PendingIntent.getActivity(c, id * 20 + 1 + mode * 5,
            Intent(c, SitePickActivity::class.java).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id).putExtra("mode", mode)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)) // 회사 목록 창
        v.setOnClickPendingIntent(vid("${pre}Prev"), pi(c, id, A_PREV, 2))
        v.setOnClickPendingIntent(vid("${pre}Next"), pi(c, id, A_NEXT, 3))
        v.setOnClickPendingIntent(vid("${pre}Ref"), pi(c, id, A_REF, 4))
        v.setOnClickPendingIntent(vid("${pre}Title"), pi(c, id, A_NOW, 0)) // 제목 누르면 이번 달(주)로
        v.setTextViewText(vid("${pre}Ref"), if (busy) "…" else "⟳")
        val openErp = PendingIntent.getActivity(c, 7, Intent(Intent.ACTION_VIEW, Uri.parse(Api.HOST + "/?tab=%EB%8B%AC%EB%A0%A5")), PendingIntent.FLAG_IMMUTABLE)
        val open = if (Api.loggedIn(c)) openErp else PendingIntent.getActivity(c, 3, Intent(c, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val err = p(c).getString("err_$id", null) ?: if (!Api.loggedIn(c)) "앱을 열어 로그인해 주세요" else null
        v.setTextViewText(vid("${pre}Msg"), "⚠ " + (err ?: "")); v.setViewVisibility(vid("${pre}Msg"), if (err != null) View.VISIBLE else View.GONE)
        val grey = Color.parseColor("#9CA3AF")
        if (month) {
            val mon = today.withDayOfMonth(1).plusMonths(off(c, id).toLong()).monthValue
            val rowsUsed = (0 until 6).count { r -> (0 until 7).any { a.plusDays((r * 7 + it).toLong()).monthValue == mon } }
            // 칸 높이에 들어가는 만큼 일정 줄 수 (위젯 크기·글자 크기로 계산, 넘치면 +N)
            val fs = c.resources.configuration.fontScale
            val opt = AppWidgetManager.getInstance(c).getAppWidgetOptions(id)
            // 세로 화면 위젯 크기 (안드로이드 12+는 정확한 크기 목록, 아니면 최소폭·최대높이)
            val sz = if (android.os.Build.VERSION.SDK_INT >= 31) runCatching { @Suppress("DEPRECATION") opt.getParcelableArrayList<android.util.SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES) }.getOrNull()?.maxByOrNull { it.height } else null
            val h = sz?.height?.toInt()?.takeIf { it > 100 } ?: opt.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0).takeIf { it > 100 } ?: 400
            val rowH = (h - 40 - 22 - 6 - (if (p(c).getString("err_$id", null) != null) 16 else 0)).toFloat() / rowsUsed
            val cap = ((rowH - 15f * fs - 1f) / (12.5f * fs + 1f)).toInt().coerceIn(1, 8)
            val w = sz?.width?.toInt()?.takeIf { it > 100 } ?: opt.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0).takeIf { it > 100 } ?: 330
            // v234: 실제 글자 폭을 재서 칸에 들어가는 만큼만 자름
            val dm = c.resources.displayMetrics
            fun cellPx(col: Int) = ((w - 8f) * (if (col == 0) 0.6f else 1f) / 6.6f - 3f) * dm.density // 일요일 칸은 0.6
            val paint = android.graphics.Paint().apply { textSize = android.util.TypedValue.applyDimension(android.util.TypedValue.COMPLEX_UNIT_SP, 9f, dm) }
            val ellW = paint.measureText("…"); val spW = paint.measureText("\u3000")
            fun fitLine(t0: String, col: Int): String { val cellPx = cellPx(col)
                // 글자 폭을 한 번에 재고 더해 가며 자름 (빠르게)
                val ws = FloatArray(t0.length); paint.getTextWidths(t0, ws)
                var t = t0; var tw = ws.sum()
                if (tw > cellPx) { var acc = 0f; var n = 0; while (n < ws.size && acc + ws[n] + ellW <= cellPx) { acc += ws[n]; n++ }
                    t = t0.take(n.coerceAtLeast(1)).trimEnd() + "…"; tw = acc + ellW }
                val pad = ((cellPx - tw) / spW).toInt().coerceIn(0, 20)
                return if (pad > 0) t + "\u3000".repeat(pad) else t
            }
            for (r in 0 until 6) {
                v.setViewVisibility(vid("r$r"), if (r < rowsUsed) View.VISIBLE else View.GONE)
                for (col in 0 until 7) { // 월~일
                    val d = a.plusDays((r * 7 + col).toLong()); val ds = d.toString()
                    val dv = vid("d$r$col")
                    v.setTextViewText(dv, d.dayOfMonth.toString())
                    val inMonth = d.monthValue == mon
                    v.setTextColor(dv, when { d == today -> Color.WHITE; !inMonth -> Color.parseColor("#CBD5E1"); col == 6 -> Color.parseColor("#2563EB"); col == 0 -> Color.parseColor("#DC2626"); else -> Color.parseColor("#111827") })
                    v.setInt(dv, "setBackgroundResource", if (d == today) R.drawable.today_num else 0)
                    val evs = byDay[ds].orEmpty()
                    // v233: 칸마다 글 상자 하나에 색 줄로 (전엔 칸마다 8개 → 무거워서 느림)
                    val shown = if (evs.size <= cap) evs.size else (cap - 1).coerceAtLeast(1)
                    val sb = android.text.SpannableStringBuilder()
                    for (k in 0 until shown) {
                        val e = evs[k]
                        val line = fitLine(e.first, col)
                        if (sb.isNotEmpty()) sb.append("\n")
                        val st = sb.length; sb.append(line)
                        val bg = if (d < today) (color(e.second) and 0x00FFFFFF) or 0x99000000.toInt() else color(e.second)
                        sb.setSpan(android.text.style.BackgroundColorSpan(bg), st, sb.length, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    }
                    if (evs.size > shown) {
                        if (sb.isNotEmpty()) sb.append("\n")
                        val st = sb.length; sb.append("+${evs.size - shown}")
                        sb.setSpan(android.text.style.ForegroundColorSpan(Color.parseColor("#6B7280")), st, sb.length, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    }
                    v.setTextViewText(vid("t$r$col"), sb)
                    v.setInt(vid("c$r$col"), "setBackgroundResource", if (d == today) R.drawable.today_cell else R.drawable.cell_line) // 오늘 칸 테두리
                    v.setOnClickPendingIntent(vid("c$r$col"), open)
                }
            }
        } else {
            val dl = if (three) days3(c, id) else (0 until 7).map { a.plusDays(it.toLong()) } // 3일 또는 월~일
            for (i in dl.indices) {
                val d = dl[i]; val evs = byDay[d.toString()].orEmpty()
                val past = d < today; val isToday = d == today
                v.setInt(vid("w$i"), "setBackgroundResource", if (isToday) R.drawable.day_today else R.drawable.day_bg)
                v.setTextViewText(vid("wd$i"), d.dayOfMonth.toString())
                v.setTextViewText(vid("ww$i"), if (isToday) "오늘" else if (three && d == today.minusDays(1)) "어제" else if (three && d == today.plusDays(1)) "내일" else d.dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.KOREAN))
                val dc = when { past -> grey; d.dayOfWeek == DayOfWeek.SUNDAY -> Color.parseColor("#DC2626"); d.dayOfWeek == DayOfWeek.SATURDAY -> Color.parseColor("#2563EB"); else -> Color.parseColor("#111827") }
                v.setTextColor(vid("wd$i"), dc); v.setTextColor(vid("ww$i"), if (isToday) Color.parseColor("#2563EB") else if (past) grey else Color.parseColor("#6B7280"))
                v.setTextViewText(vid("we$i"), if (evs.isEmpty()) (if (data == null) "" else "일정 없음") else evs.joinToString("\n") { it.first })
                v.setTextColor(vid("we$i"), if (past || evs.isEmpty()) grey else Color.parseColor("#111827"))
                v.setOnClickPendingIntent(vid("w$i"), open)
            }
        }
        AppWidgetManager.getInstance(c).updateAppWidget(id, v)
    }

    private fun refresh(c: Context, ids: IntArray, done: () -> Unit) {
        thread { // 그리기·읽기 모두 뒤에서 (화면 멈춤 없음)
            cleanOld(c)
            ids.forEach { draw(c, it, busy = true) }
            val changed = ids.map { load(c, it) }
            run {
                ids.forEachIndexed { k, id ->
                    if (changed[k]) draw(c, id) // 달라졌을 때만 전체 다시 그리기
                    else { // 같으면 ⟳ 표시만 되돌림 (가볍게)
                        val v = RemoteViews(c.packageName, when (mode) { 0 -> R.layout.widget_month; 1 -> R.layout.widget_week; else -> R.layout.widget_days })
                        v.setTextViewText(c.resources.getIdentifier((if (month) "m" else "w") + "Ref", "id", c.packageName), "⟳")
                        AppWidgetManager.getInstance(c).partiallyUpdateAppWidget(id, v)
                    }
                }
                done()
            }
        }
    }

    override fun onUpdate(c: Context, m: AppWidgetManager, ids: IntArray) { TodayWidget.schedule(c); val pr = goAsync(); refresh(c, ids) { pr.finish() } }

    override fun onReceive(c: Context, i: Intent) {
        super.onReceive(c, i)
        val act = i.action ?: return
        if (act !in listOf(A_PREV, A_NEXT, A_SITE, A_REF, A_NOW)) return
        val ids = if (i.getBooleanExtra("all", false)) AppWidgetManager.getInstance(c).getAppWidgetIds(ComponentName(c, this::class.java))
            else intArrayOf(i.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1)).filter { it >= 0 }.toIntArray()
        if (ids.isEmpty()) return
        for (id in ids) when (act) {
            A_PREV -> p(c).edit().putInt("off_$id", off(c, id) - 1).apply()
            A_NEXT -> p(c).edit().putInt("off_$id", off(c, id) + 1).apply()
            A_NOW -> p(c).edit().putInt("off_$id", 0).apply()
            A_SITE -> p(c).edit().putString("site_$id", SITES[(SITES.indexOf(site(c, id)) + 1) % SITES.size]).apply()
        }
        val pr = goAsync(); refresh(c, ids) { pr.finish() }
    }

    /** 위젯 크기를 바꾸면 들어가는 줄 수 다시 계산 */
    override fun onAppWidgetOptionsChanged(c: Context, m: AppWidgetManager, id: Int, o: android.os.Bundle) { if (month) { val pr = goAsync(); thread { draw(c, id); pr.finish() } } }

    override fun onDeleted(c: Context, ids: IntArray) { val e = p(c).edit(); val keys = p(c).all.keys
        ids.forEach { id -> e.remove("site_$id").remove("off_$id").remove("data_$id").remove("err_$id"); keys.filter { it.startsWith("keep_${id}_") }.forEach { e.remove(it) }
            c.cacheDir.listFiles { f -> f.name.startsWith("cal_${id}_") }?.forEach { it.delete() } }; e.apply() }
}

class MonthWidget : CalWidget(0)
class WeekWidget : CalWidget(1)
class DayWidget : CalWidget(2)
