package kr.canaan.erpwidget

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context

/** 인터넷이 끊겨서 못 받았을 때: 휴대폰이 인터넷에 다시 붙으면 위젯 3개를 알아서 새로 받음. */
class NetJob : JobService() {
    companion object {
        private const val ID = 7701
        fun later(c: Context) {
            val js = c.getSystemService(JobScheduler::class.java) ?: return
            if (js.getPendingJob(ID) != null) return
            js.schedule(JobInfo.Builder(ID, ComponentName(c, NetJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setMinimumLatency(5000).build())
        }
    }
    override fun onStartJob(p: JobParameters): Boolean {
        // 인터넷이 다시 된 순간: 이 작업 안에서 바로 받기 (작업 안에서는 절전 중에도 인터넷 허용)
        val c = applicationContext
        kotlin.concurrent.thread {
            if (Api.loggedIn(c) && TodayWidget.ids(c).isNotEmpty()) { runCatching { Api.loadToday(c) }.onFailure { Api.setErr(c, Api.friendly(it)) }; runCatching { TodayWidget.redraw(c) } }
            for (w in listOf(MonthWidget(), WeekWidget(), DayWidget())) runCatching { w.syncAll(c) }
            jobFinished(p, false)
        }
        return true
    }
    override fun onStopJob(p: JobParameters) = true
}
