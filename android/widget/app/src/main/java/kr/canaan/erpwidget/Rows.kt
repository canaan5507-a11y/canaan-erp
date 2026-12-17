package kr.canaan.erpwidget

import org.json.JSONObject
import java.text.NumberFormat
import java.util.Locale

/** 위젯 한 줄 */
data class Row(val kind: String, val id: String, val done: Boolean, val main: String, val sub: String, val amt: String = "", val late: Boolean = false, val acct: String = "", val acctShow: String = "")

object Rows {
    private val nf = NumberFormat.getInstance(Locale.KOREA)
    private fun hm(iso: String?): String {
        if (iso.isNullOrEmpty()) return ""
        return runCatching {
            val t = java.time.OffsetDateTime.parse(iso).atZoneSameInstant(java.time.ZoneId.of("Asia/Seoul"))
            "%d/%d %02d:%02d".format(t.monthValue, t.dayOfMonth, t.hour, t.minute)
        }.getOrDefault("")
    }
    private fun md(d: String) = runCatching { "${d.substring(5, 7).toInt()}/${d.substring(8, 10).toInt()}" }.getOrDefault(d)

    fun build(o: JSONObject?): List<Row> {
        if (o == null) return emptyList()
        val today = o.optString("today")
        val out = ArrayList<Row>()
        val adv = o.optJSONArray("adv")
        if (adv != null && adv.length() > 0) {
            out.add(Row("sec", "s1", false, "💰 가불", ""))
            if (adv.length() >= 2) { // v228: 맨 위 「전체 완료」 체크칸 (사용자 12-17)
                var left = 0; for (i in 0 until adv.length()) { val at = adv.getJSONObject(i).optString("at"); if (at.isEmpty() || at == "null") left++ }
                out.add(Row("advall", "all", left == 0, "전체 완료", if (left == 0) "✓ ${adv.length()}건 모두 확인함" else "${adv.length()}건 중 ${left}건 확인 전 · 누르면 모두 ✓"))
            }
            for (i in 0 until adv.length()) {
                val a = adv.getJSONObject(i)
                val at = a.optString("at").takeIf { it.isNotEmpty() && it != "null" }
                val d = a.optString("d"); val late = d < today && at == null
                val ym = a.optString("ym").let { if (it.length >= 7) "${it.substring(5).toInt()}월 공제" else "" }
                val sub = if (at != null) "✓ ${a.optString("by")} ${hm(at)}" else listOf(if (late) "${md(d)} 지난 것" else null, a.optString("co"), ym, "확인 전").filterNotNull().filter { it.isNotEmpty() }.joinToString(" · ")
                val acct = a.optString("acct").trim().takeIf { it != "null" } ?: ""
                val show = if (acct.isEmpty()) "" else listOf(a.optString("bank"), acct, a.optString("acm")).map { it.trim() }.filter { it.isNotEmpty() && it != "null" }.joinToString(" ")
                out.add(Row("adv", a.optString("id"), at != null, a.optString("nm"), sub, nf.format(a.optLong("a")) + "원", late, acct, show))
            }
        }
        val todo = o.optJSONArray("todo")
        val todoErr = o.optString("todoErr").takeIf { it.isNotEmpty() && it != "null" }
        if ((todo != null && todo.length() > 0) || todoErr != null) out.add(Row("sec", "s2", false, "📝 체크리스트", ""))
        if (todoErr != null) out.add(Row("info", "e", false, "체크리스트 준비 전", todoErr))
        if (todo != null) for (i in 0 until todo.length()) {
            val t = todo.getJSONObject(i)
            val at = t.optString("at").takeIf { it.isNotEmpty() && it != "null" }
            val made = t.optString("made").takeIf { it.isNotEmpty() && it != "null" }
            out.add(Row("todo", t.optLong("id").toString(), at != null, t.optString("text"),
                if (at != null) "✓ ${t.optString("by")} ${hm(at)}" else ("확인 전" + (made?.let { " · 적은 사람 $it" } ?: ""))))
        }
        return out
    }

    fun left(rows: List<Row>) = rows.count { (it.kind == "adv" || it.kind == "todo") && !it.done }
}
