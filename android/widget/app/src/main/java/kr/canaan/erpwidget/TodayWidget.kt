package kr.canaan.erpwidget

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale
import kotlin.concurrent.thread

/** 바탕화면 위젯: 오늘 가불 + 체크리스트. 줄을 누르면 바로 체크(다시 누르면 취소). */
class TodayWidget : AppWidgetProvider() {
    companion object {
        const val ACT_TAP = "kr.canaan.erpwidget.TAP"
        const val ACT_REFRESH = "kr.canaan.erpwidget.REFRESH"

        fun ids(c: Context): IntArray = AppWidgetManager.getInstance(c).getAppWidgetIds(ComponentName(c, TodayWidget::class.java))

        /** 저장된 내용으로 위젯 다시 그리기 (인터넷 안 씀) */
        fun redraw(c: Context, busy: Boolean = false) {
            val m = AppWidgetManager.getInstance(c)
            val o = Api.cached(c)
            val rows = Rows.build(o)
            val today = LocalDate.now(ZoneId.of("Asia/Seoul"))
            val head = "오늘 가불·체크 ${today.monthValue}/${today.dayOfMonth}(${today.dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.KOREAN)})"
            val left = Rows.left(rows)
            for (id in ids(c)) {
                val v = RemoteViews(c.packageName, R.layout.widget_today)
                v.setTextViewText(R.id.title, head)
                v.setTextViewText(R.id.count, if (busy) "…" else if (o == null) "" else if (left > 0) "남은 것 $left" else "다 함 ✓")
                val svc = Intent(c, TodayService::class.java).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
                svc.data = Uri.parse(svc.toUri(Intent.URI_INTENT_SCHEME))
                v.setRemoteAdapter(R.id.list, svc)
                v.setEmptyView(R.id.list, R.id.empty)
                val err = Api.lastErr(c)
                v.setTextViewText(R.id.empty, when {
                    !Api.loggedIn(c) -> "앱을 열어 이름·비밀번호 4자리로\n로그인해 주세요"
                    o == null -> err ?: "불러오는 중…"
                    o.optBoolean("noAdv") -> "이 계정은 가불·체크리스트를\n보여 주지 않아요"
                    else -> "오늘 가불·체크리스트가 없어요\n＋ 추가로 체크리스트를 적을 수 있어요"
                })
                val at = Api.cacheAt(c)
                val foot = (Api.name(c)?.let { "$it · " } ?: "") + (if (at > 0) "%tH:%<tM 받아 옴".format(at) else "") + (err?.let { " · ⚠ $it" } ?: "")
                v.setTextViewText(R.id.foot, foot)
                v.setViewVisibility(R.id.foot, if (foot.isBlank()) View.GONE else View.VISIBLE)
                // v235: 투명 화면을 열면 바탕화면이 버벅여서 다시 바로 위젯으로 (복사도 여기서)
                val tap = PendingIntent.getBroadcast(c, 1, Intent(c, TodayWidget::class.java).setAction(ACT_TAP).addFlags(Intent.FLAG_RECEIVER_FOREGROUND),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
                v.setPendingIntentTemplate(R.id.list, tap)
                v.setOnClickPendingIntent(R.id.refresh, PendingIntent.getBroadcast(c, 2, Intent(c, TodayWidget::class.java).setAction(ACT_REFRESH).addFlags(Intent.FLAG_RECEIVER_FOREGROUND),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
                val open = PendingIntent.getActivity(c, 3, Intent(c, MainActivity::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
                // v266: 제목·남은 개수 누르면 ERP 「가불」 화면 바로 (로그인 전이면 앱)
                val gaBul = PendingIntent.getActivity(c, 6, Intent(Intent.ACTION_VIEW, Uri.parse(Api.HOST + "/?tab=%EA%B0%80%EB%B6%88")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
                v.setOnClickPendingIntent(R.id.title, if (Api.loggedIn(c)) gaBul else open)
                v.setOnClickPendingIntent(R.id.count, if (Api.loggedIn(c)) gaBul else open)
                // v243: 위젯에서 체크리스트 추가 (작은 입력창 → ERP 가불 탭 체크리스트와 같은 목록, 모두 공유)
                v.setViewVisibility(R.id.add, if (o?.optBoolean("noAdv") == true) View.GONE else View.VISIBLE) // v270: 대한전선 계정
                v.setOnClickPendingIntent(R.id.add, if (Api.loggedIn(c)) PendingIntent.getActivity(c, 5, Intent(c, AddTodoActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE) else open)
                v.setOnClickPendingIntent(R.id.empty, if (Api.loggedIn(c)) PendingIntent.getBroadcast(c, 4, Intent(c, TodayWidget::class.java).setAction(ACT_REFRESH).addFlags(Intent.FLAG_RECEIVER_FOREGROUND),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE) else open)
                m.updateAppWidget(id, v)
            }
            m.notifyAppWidgetViewDataChanged(ids(c), R.id.list)
        }

        /** 서버에서 새로 받아 오기 */
        fun refresh(c: Context, done: (() -> Unit)? = null) {
            if (!Api.loggedIn(c)) { redraw(c); done?.invoke(); return }
            redraw(c, busy = true)
            thread {
                try { Api.loadToday(c) } catch (e: Exception) { Api.setErr(c, Api.friendly(e)); if (Api.isNet(e)) NetJob.later(c) }
                Handler(Looper.getMainLooper()).post { redraw(c); done?.invoke() }
            }
        }

        /** 15분마다 새로 받기 (휴대폰이 알아서 조금 늦출 수 있음) */
        /** 확인 안 한 가불 전부 체크 (맨 위 「전체 완료」 칸) */
        fun checkAll(c: Context, ids: List<String>, on: Boolean, done: (String?) -> Unit) {
            val o = Api.cached(c)
            o?.optJSONArray("adv")?.let { arr -> val now = java.time.OffsetDateTime.now().toString()
                for (k in 0 until arr.length()) { val x = arr.getJSONObject(k); if (x.optString("id") in ids) { if (on) { x.put("at", now); x.put("by", Api.name(c) ?: "") } else { x.put("at", JSONObject.NULL); x.put("by", JSONObject.NULL) } } }
                Api.saveCache(c, o) }
            redraw(c, busy = true)
            thread {
                val err = try { Api.setAdvMany(c, ids, on); runCatching { Api.loadToday(c) }; null } catch (e: Exception) { runCatching { Api.loadToday(c) }; "저장 못 함: " + Api.friendly(e) }
                Handler(Looper.getMainLooper()).post { redraw(c); done(err) }
            }
        }

        fun schedule(c: Context) {
            val am = c.getSystemService(AlarmManager::class.java)
            val pi = PendingIntent.getBroadcast(c, 9, Intent(c, TodayWidget::class.java).setAction(ACT_REFRESH).putExtra("alarm", true), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            am.setInexactRepeating(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + AlarmManager.INTERVAL_FIFTEEN_MINUTES, AlarmManager.INTERVAL_FIFTEEN_MINUTES, pi)
        }
    }

    override fun onUpdate(c: Context, m: AppWidgetManager, ids: IntArray) { schedule(c); refresh(c) }
    override fun onEnabled(c: Context) { schedule(c) }

    override fun onReceive(c: Context, i: Intent) {
        super.onReceive(c, i)
        when (i.action) {
            ACT_REFRESH -> { if (i.getBooleanExtra("alarm", false)) CalWidget.refreshAll(c); if (ids(c).isEmpty()) return; refresh(c) }
            ACT_TAP -> {
                val kind = i.getStringExtra("kind") ?: return
                // v233: 켤지 끌지는 누른 순간 휴대폰에 저장된 상태로 정함 (줄에 붙은 값이 옛것이라 체크가 안 풀리던 문제)
                val cache = Api.cached(c)
                fun doneNow(arrName: String, id: String?): Boolean? = cache?.optJSONArray(arrName)?.let { arr ->
                    (0 until arr.length()).map { arr.getJSONObject(it) }.firstOrNull { (if (arrName == "adv") it.optString("id") else it.optLong("id").toString()) == id }
                        ?.let { val a = it.optString("at"); a.isNotEmpty() && a != "null" } }
                val on = when (kind) {
                    "advall" -> cache?.optJSONArray("adv")?.let { arr -> (0 until arr.length()).any { val a = arr.getJSONObject(it).optString("at"); a.isEmpty() || a == "null" } } ?: i.getBooleanExtra("on", true)
                    "adv", "todo" -> doneNow(kind, i.getStringExtra("id"))?.not() ?: i.getBooleanExtra("on", true)
                    else -> i.getBooleanExtra("on", true)
                }
                if (kind == "copy") { // v231: 계좌번호 복사 (체크는 안 바뀜)
                    val acct = i.getStringExtra("acct") ?: return
                    val ok = runCatching { c.getSystemService(android.content.ClipboardManager::class.java)!!.setPrimaryClip(android.content.ClipData.newPlainText("계좌번호", acct)) }.isSuccess
                    if (ok) Toast.makeText(c, "${i.getStringExtra("nm") ?: ""} 계좌번호 복사됨\n$acct", Toast.LENGTH_SHORT).show()
                    else runCatching { c.startActivity(Intent(c, TapActivity::class.java).putExtras(i).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } // 막히면 투명 화면으로 복사
                    return
                }
                if (kind == "advall") { // 전체 완료 체크칸: 켜면 확인 안 한 것 모두 ✓, 끄면 모두 취소
                    val arr = Api.cached(c)?.optJSONArray("adv") ?: return
                    val all = (0 until arr.length()).map { arr.getJSONObject(it) }
                    val pick = (if (on) all.filter { val a = it.optString("at"); a.isEmpty() || a == "null" } else all).map { it.optString("id") }
                    if (pick.isEmpty()) return
                    val p = goAsync()
                    checkAll(c, pick, on) { err -> err?.let { Toast.makeText(c, it, Toast.LENGTH_LONG).show() }; p.finish() }
                    return
                }
                val id = i.getStringExtra("id") ?: return
                // 1) 화면에 먼저 바로 ✓ 표시
                mark(c, kind, id, on)
                redraw(c, busy = true)
                val p = goAsync()
                thread {
                    var msg: String? = null
                    try {
                        if (kind == "adv") Api.setAdv(c, id, on) else Api.setTodo(c, id.toLong(), on)
                        runCatching { Api.loadToday(c) }
                    } catch (e: Exception) {
                        msg = "저장 못 함: " + Api.friendly(e)
                        mark(c, kind, id, !on) // 되돌리기
                    }
                    Handler(Looper.getMainLooper()).post {
                        redraw(c)
                        msg?.let { Toast.makeText(c, it, Toast.LENGTH_LONG).show() }
                        p.finish()
                    }
                }
            }
        }
    }

    /** 저장된 목록에서 그 줄만 체크/취소로 바꿔 둠 */
    private fun mark(c: Context, kind: String, id: String, on: Boolean) {
        val o = Api.cached(c) ?: return
        val arr: JSONArray = o.optJSONArray(if (kind == "adv") "adv" else "todo") ?: return
        val now = java.time.OffsetDateTime.now().toString()
        for (k in 0 until arr.length()) {
            val x: JSONObject = arr.getJSONObject(k)
            val same = if (kind == "adv") x.optString("id") == id else x.optLong("id").toString() == id
            if (same) { if (on) { x.put("at", now); x.put("by", Api.name(c) ?: "") } else { x.put("at", JSONObject.NULL); x.put("by", JSONObject.NULL) } }
        }
        Api.saveCache(c, o)
    }
}
