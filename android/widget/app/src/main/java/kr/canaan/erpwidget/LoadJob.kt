package kr.canaan.erpwidget

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Build
import kotlin.concurrent.thread

/**
 * v237: 위젯 새로 받기는 전부 이 작업에서. 휴대폰이 절전 중이어도 "급한 작업(expedited)"은 인터넷을 쓸 수 있음
 * (위젯 리시버에서 바로 받으면 절전·백그라운드 제한에 막혀 "인터넷 연결이 안 돼요"가 남던 문제)
 */
class LoadJob : JobService() {
    companion object {
        private const val ID = 7702
        fun run(c: Context) {
            val js = c.getSystemService(JobScheduler::class.java) ?: return
            fun b() = JobInfo.Builder(ID, ComponentName(c, LoadJob::class.java)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            var r = JobScheduler.RESULT_FAILURE
            if (Build.VERSION.SDK_INT >= 31) r = runCatching { js.schedule(b().setExpedited(true).build()) }.getOrDefault(JobScheduler.RESULT_FAILURE)
            if (r != JobScheduler.RESULT_SUCCESS) runCatching { js.schedule(b().build()) }
        }
    }

    override fun onStartJob(p: JobParameters): Boolean {
        val c = applicationContext
        thread {
            if (Api.loggedIn(c) && TodayWidget.ids(c).isNotEmpty()) {
                try { Api.loadToday(c) } catch (e: Exception) { Api.setErr(c, Api.friendly(e)) }
                runCatching { TodayWidget.redraw(c) }
            }
            for (w in listOf(MonthWidget(), WeekWidget(), DayWidget())) runCatching { w.syncAll(c) }
            jobFinished(p, false)
        }
        return true
    }

    override fun onStopJob(p: JobParameters) = true
}
