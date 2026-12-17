package kr.canaan.erpwidget

import android.app.Activity
import android.app.AlertDialog
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle

/** 달력 위젯 회사 버튼(▾) → 회사 목록에서 고르기 */
class SitePickActivity : Activity() {
    override fun onCreate(s: Bundle?) {
        super.onCreate(s)
        val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1)
        val mode = intent.getIntExtra("mode", 0)
        if (id < 0) { finish(); return }
        val p = getSharedPreferences("cal", MODE_PRIVATE)
        val cur = CalWidget.SITES.indexOf(p.getString("site_$id", "전체")).coerceAtLeast(0)
        val names = CalWidget.SITES.map { if (it == "전체") "전체 회사" else it }.toTypedArray()
        AlertDialog.Builder(this)
            .setTitle("어느 회사 달력을 볼까요?")
            .setSingleChoiceItems(names, cur) { d, which ->
                p.edit().putString("site_$id", CalWidget.SITES[which]).apply()
                sendBroadcast(Intent(this, when (mode) { 0 -> MonthWidget::class.java; 1 -> WeekWidget::class.java; else -> DayWidget::class.java })
                    .setAction(CalWidget.A_REF).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id))
                d.dismiss(); finish()
            }
            .setNegativeButton("닫기") { _, _ -> finish() }
            .setOnCancelListener { finish() }
            .show()
    }
}
