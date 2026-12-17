package kr.canaan.erpwidget

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.os.Bundle
import android.widget.Toast

/** v233: 위젯 줄 누름을 받는 투명 화면. 앱이 앞에 있어야 복사가 확실히 됨 → 복사는 여기서, 체크는 위젯으로 넘김 */
class TapActivity : Activity() {
    override fun onCreate(s: Bundle?) {
        super.onCreate(s)
        val kind = intent.getStringExtra("kind")
        if (kind == "copy") {
            val acct = intent.getStringExtra("acct").orEmpty()
            if (acct.isNotEmpty()) {
                getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("계좌번호", acct))
                Toast.makeText(applicationContext, "${intent.getStringExtra("nm").orEmpty()} 계좌번호 복사됨\n$acct", Toast.LENGTH_SHORT).show()
            }
        } else if (kind != null) {
            sendBroadcast(Intent(this, TodayWidget::class.java).setAction(TodayWidget.ACT_TAP).putExtras(intent))
        }
        finish()
        overridePendingTransition(0, 0)
    }
}
