package kr.canaan.erpwidget

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.widget.RemoteViews
import android.widget.RemoteViewsService

class TodayService : RemoteViewsService() {
    override fun onGetViewFactory(intent: Intent): RemoteViewsFactory = Factory(applicationContext)

    class Factory(private val c: Context) : RemoteViewsFactory {
        private var rows: List<Row> = emptyList()
        override fun onCreate() {}
        override fun onDataSetChanged() { rows = Rows.build(Api.cached(c)) }
        override fun onDestroy() {}
        override fun getCount() = rows.size
        override fun getViewTypeCount() = 2
        override fun getItemId(i: Int) = (rows.getOrNull(i)?.let { it.kind + it.id } ?: "").hashCode().toLong()
        override fun hasStableIds() = true
        override fun getLoadingView(): RemoteViews? = null
        override fun getViewAt(i: Int): RemoteViews {
            val r = rows.getOrNull(i) ?: return RemoteViews(c.packageName, R.layout.widget_sec)
            if (r.kind == "sec") return RemoteViews(c.packageName, R.layout.widget_sec).apply {
                setTextViewText(R.id.sec, r.main)
                setViewVisibility(R.id.secBtn, android.view.View.GONE)
            }
            val v = RemoteViews(c.packageName, R.layout.widget_row)
            v.setTextViewText(R.id.main, r.main)
            v.setTextViewText(R.id.sub, r.sub)
            v.setTextViewText(R.id.amt, r.amt)
            v.setTextColor(R.id.main, if (r.done) Color.parseColor("#9CA3AF") else Color.parseColor("#111827"))
            v.setTextColor(R.id.amt, if (r.done) Color.parseColor("#9CA3AF") else Color.parseColor("#111827"))
            v.setTextColor(R.id.sub, when { r.done -> Color.parseColor("#16A34A"); r.late -> Color.parseColor("#C2410C"); else -> Color.parseColor("#6B7280") })
            if (r.kind == "info") {
                v.setInt(R.id.box, "setBackgroundResource", 0); v.setTextViewText(R.id.box, "")
                return v
            }
            v.setInt(R.id.box, "setBackgroundResource", if (r.done) R.drawable.box_on else R.drawable.box_off)
            v.setTextViewText(R.id.box, if (r.done) "✓" else "")
            v.setContentDescription(R.id.row, (if (r.done) "완료, " else "확인 전, ") + r.main)
            // v231: 가불 계좌번호 + 「복사」
            v.setViewVisibility(R.id.acctRow, if (r.acct.isEmpty()) android.view.View.GONE else android.view.View.VISIBLE)
            if (r.acct.isNotEmpty()) {
                v.setTextViewText(R.id.acct, r.acctShow)
                v.setOnClickFillInIntent(R.id.copy, Intent().putExtra("kind", "copy").putExtra("id", r.id).putExtra("acct", r.acct).putExtra("nm", r.main))
            }
            v.setOnClickFillInIntent(R.id.row, Intent().putExtra("kind", r.kind).putExtra("id", r.id).putExtra("on", !r.done))
            return v
        }
    }
}
