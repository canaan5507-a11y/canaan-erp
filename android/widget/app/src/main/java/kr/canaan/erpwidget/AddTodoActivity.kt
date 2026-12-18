package kr.canaan.erpwidget

import android.app.Activity
import android.app.AlertDialog
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.view.WindowManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.Toast
import kotlin.concurrent.thread

/** v243: 위젯 「＋ 추가」 → 체크리스트 한 줄 적기 (ERP 가불 탭 체크리스트와 같은 목록, 모두에게 보임) */
class AddTodoActivity : Activity() {
    override fun onCreate(s: Bundle?) {
        super.onCreate(s)
        val pad = (20 * resources.displayMetrics.density).toInt()
        val ed = EditText(this).apply {
            hint = "예: 기숙사 전기요금 확인"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            filters = arrayOf(android.text.InputFilter.LengthFilter(200))
            isSingleLine = true
        }
        val box = FrameLayout(this).apply { setPadding(pad, pad / 2, pad, 0); addView(ed) }
        val d = AlertDialog.Builder(this)
            .setTitle("📝 체크리스트에 추가")
            .setMessage("적으면 ERP와 모든 사람 위젯에 같이 보여요")
            .setView(box)
            .setPositiveButton("추가", null)
            .setNegativeButton("닫기") { _, _ -> finish() }
            .setOnCancelListener { finish() }
            .create()
        d.window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE)
        d.setOnShowListener {
            val ok = d.getButton(AlertDialog.BUTTON_POSITIVE)
            fun send() {
                val t = ed.text.toString().replace(Regex("\\s+"), " ").trim()
                if (t.isEmpty()) { ed.error = "내용을 적어주세요"; return }
                ok.isEnabled = false; ed.isEnabled = false
                val app = applicationContext
                thread {
                    val err = try { Api.addTodo(app, t); runCatching { Api.loadToday(app) }; null } catch (e: Exception) { Api.friendly(e) }
                    Handler(Looper.getMainLooper()).post {
                        TodayWidget.redraw(app)
                        if (err == null) { Toast.makeText(app, "체크리스트에 추가했어요", Toast.LENGTH_SHORT).show(); d.dismiss(); finish() }
                        else { Toast.makeText(app, "추가 못 함: $err", Toast.LENGTH_LONG).show(); ok.isEnabled = true; ed.isEnabled = true }
                    }
                }
            }
            ok.setOnClickListener { send() }
            ed.setOnEditorActionListener { _, _, _ -> send(); true }
            ed.requestFocus()
        }
        d.show()
    }
}
