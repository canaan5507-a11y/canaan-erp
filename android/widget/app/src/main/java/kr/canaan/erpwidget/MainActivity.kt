package kr.canaan.erpwidget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import kotlin.concurrent.thread

class MainActivity : Activity() {
    private val ui = Handler(Looper.getMainLooper())
    override fun onCreate(s: Bundle?) {
        super.onCreate(s)
        setContentView(R.layout.activity_main)
        val msg = findViewById<TextView>(R.id.msg)
        findViewById<Button>(R.id.loginBtn).setOnClickListener { b ->
            val name = findViewById<EditText>(R.id.name).text.toString().trim()
            val pin = findViewById<EditText>(R.id.pin).text.toString().trim()
            if (name.isEmpty() || !Regex("^\\d{4}$").matches(pin)) { msg.text = "이름과 숫자 4자리를 넣어 주세요."; return@setOnClickListener }
            b.isEnabled = false; msg.text = "로그인 중…"
            thread {
                val err = try { Api.login(this, name, pin); null } catch (e: Exception) { e.message ?: "인터넷 연결을 확인해 주세요" }
                ui.post {
                    b.isEnabled = true
                    msg.text = err ?: ""
                    if (err == null) { TodayWidget.refresh(this); CalWidget.refreshAll(this); show() }
                }
            }
        }
        fun pin(cls: Class<*>) {
            val m = AppWidgetManager.getInstance(this)
            if (m.isRequestPinAppWidgetSupported) m.requestPinAppWidget(ComponentName(this, cls), null, null)
            else msg.text = "바탕화면 빈 곳을 꾹 누르고 → 위젯 → 가나안ERP 위젯을 골라 주세요."
        }
        findViewById<Button>(R.id.pinBtn).setOnClickListener { pin(TodayWidget::class.java) }
        findViewById<Button>(R.id.pinMonth).setOnClickListener { pin(MonthWidget::class.java) }
        findViewById<Button>(R.id.pinWeek).setOnClickListener { pin(WeekWidget::class.java) }
        findViewById<Button>(R.id.pinDays).setOnClickListener { pin(DayWidget::class.java) }
        findViewById<Button>(R.id.refreshBtn).setOnClickListener { b ->
            b.isEnabled = false; msg.text = "불러오는 중…"
            CalWidget.refreshAll(this)
            TodayWidget.refresh(this) { b.isEnabled = true; msg.text = Api.lastErr(this) ?: "새로 불러왔어요." ; msg.setTextColor(if (Api.lastErr(this) == null) 0xFF15803D.toInt() else 0xFFB91C1C.toInt()) }
        }
        findViewById<TextView>(R.id.logout).setOnClickListener { Api.logout(this); TodayWidget.redraw(this); show() }
        show()
    }

    /** 앱을 열 때마다 위젯도 새로 받기 (앱이 앞에 있으면 인터넷이 항상 됨) */
    override fun onResume() {
        super.onResume()
        if (Api.loggedIn(this)) { CalWidget.refreshAll(this); TodayWidget.refresh(this) }
    }

    private fun show() {
        val inn = Api.loggedIn(this)
        findViewById<View>(R.id.loginBox).visibility = if (inn) View.GONE else View.VISIBLE
        findViewById<View>(R.id.inBox).visibility = if (inn) View.VISIBLE else View.GONE
        findViewById<TextView>(R.id.who).text = "✓ ${Api.name(this) ?: ""} 으로 로그인됨"
    }
}
