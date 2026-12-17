package kr.canaan.erpwidget

import android.app.Activity
import android.app.AlertDialog
import android.os.Bundle
import android.widget.Toast

/** 위젯 「전체 완료」 → 한 번 더 확인하는 작은 창 */
class ConfirmActivity : Activity() {
    override fun onCreate(s: Bundle?) {
        super.onCreate(s)
        val arr = Api.cached(this)?.optJSONArray("adv")
        val ids = ArrayList<String>(); var sum = 0L
        if (arr != null) for (k in 0 until arr.length()) { val x = arr.getJSONObject(k)
            val at = x.optString("at"); if (at.isEmpty() || at == "null") { ids.add(x.optString("id")); sum += x.optLong("a") } }
        if (ids.isEmpty()) { finish(); return }
        AlertDialog.Builder(this)
            .setTitle("가불 전체 완료")
            .setMessage("확인 안 한 가불 ${ids.size}건 (%,d원)을 모두 완료로 체크할까요?\n체크한 사람: ${Api.name(this) ?: ""}".format(sum))
            .setPositiveButton("모두 체크") { _, _ ->
                val app = applicationContext
                TodayWidget.checkAll(app, ids) { err -> Toast.makeText(app, err ?: "✓ ${ids.size}건 완료로 체크했어요", Toast.LENGTH_LONG).show() }
                finish()
            }
            .setNegativeButton("취소") { _, _ -> finish() }
            .setOnCancelListener { finish() }
            .show()
    }
}
