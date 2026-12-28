package kr.canaan.erpwidget

import android.content.Context
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** ERP 서버(Cloudflare Worker)와 이야기하는 곳. 로그인 정보는 이 휴대폰 안(SharedPreferences)에만 저장. */
object Api {
    const val HOST = "https://canaan-erp.canaan5507.workers.dev"

    class ApiErr(val code: Int, msg: String) : Exception(msg)

    private fun prefs(c: Context) = c.getSharedPreferences("erp", Context.MODE_PRIVATE)
    fun name(c: Context): String? = prefs(c).getString("name", null)
    fun loggedIn(c: Context) = prefs(c).getString("refresh", null) != null
    fun cached(c: Context): JSONObject? = prefs(c).getString("today", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    fun saveCache(c: Context, o: JSONObject) = prefs(c).edit().putString("today", o.toString()).putLong("at", System.currentTimeMillis()).apply()
    fun cacheAt(c: Context) = prefs(c).getLong("at", 0L)
    fun lastErr(c: Context): String? = prefs(c).getString("err", null)
    fun setErr(c: Context, e: String?) = prefs(c).edit().putString("err", e).apply()
    fun logout(c: Context) = prefs(c).edit().clear().apply()

    /** 인터넷(와이파이·데이터) 문제인지 */
    fun isNet(e: Throwable): Boolean = e is java.io.IOException
    /** 사람이 읽기 쉬운 오류 글 (영어 오류 대신) */
    fun friendly(e: Throwable): String = if (isNet(e)) "인터넷 연결이 안 돼요 (${e.javaClass.simpleName}${e.message?.let { ": " + it.take(60) } ?: ""}) · ⟳" else (e.message ?: "불러오기 실패 · ⟳ 눌러 다시")

    /** 휴대폰이 막 깨어나 인터넷이 아직 안 붙었을 때를 위해 2번 더 시도 (2초·5초 뒤) */
    private fun call(path: String, body: JSONObject, token: String?): JSONObject {
        var last: java.io.IOException? = null
        for (wait in longArrayOf(0, 1500)) {
            if (wait > 0) Thread.sleep(wait)
            try { return call1(path, body, token) } catch (e: java.io.IOException) { last = e }
        }
        throw last!!
    }

    private fun call1(path: String, body: JSONObject, token: String?): JSONObject {
        val con = URL(HOST + path).openConnection() as HttpURLConnection
        con.requestMethod = "POST"; con.connectTimeout = 7000; con.readTimeout = 12000; con.doOutput = true
        con.setRequestProperty("content-type", "application/json")
        if (token != null) con.setRequestProperty("authorization", "Bearer $token")
        con.outputStream.use { it.write(body.toString().toByteArray()) }
        val code = con.responseCode
        val txt = (if (code < 400) con.inputStream else con.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
        val o = runCatching { JSONObject(txt) }.getOrElse { JSONObject() }
        if (code >= 400) throw ApiErr(code, o.optString("message", "서버 오류 ($code)"))
        return o
    }

    fun login(c: Context, name: String, pin: String) {
        val o = call("/api/login", JSONObject().put("name", name).put("pin", pin), null)
        prefs(c).edit().putString("access", o.getString("access_token")).putString("refresh", o.getString("refresh_token"))
            .putString("name", o.optString("name", name)).remove("today").remove("err").apply()
    }

    /** 로그인이 필요한 요청. 1시간마다 만료되는 열쇠는 자동으로 새로 받음. */
    @Synchronized
    fun authed(c: Context, path: String, body: JSONObject = JSONObject()): JSONObject {
        val p = prefs(c)
        val access = p.getString("access", null)
        try {
            if (access != null) return call(path, body, access)
        } catch (e: ApiErr) {
            if (e.code != 401) throw e
        }
        val refresh = p.getString("refresh", null) ?: throw ApiErr(401, "앱을 열어 로그인해 주세요.")
        val t = try { call("/api/refresh", JSONObject().put("refresh_token", refresh), null) } catch (e: ApiErr) {
            if (e.code == 401) { p.edit().remove("access").remove("refresh").apply(); throw ApiErr(401, "로그인이 만료됐어요. 앱을 열어 다시 로그인해 주세요.") }
            throw e
        }
        p.edit().putString("access", t.getString("access_token")).putString("refresh", t.getString("refresh_token")).apply()
        return call(path, body, t.getString("access_token"))
    }

    fun loadToday(c: Context): JSONObject {
        val o = authed(c, "/api/widget/today")
        saveCache(c, o); setErr(c, null)
        return o
    }

    fun setAdv(c: Context, id: String, on: Boolean) { authed(c, "/api/advcheck/set", JSONObject().put("id", id).put("on", on)) }
    fun setAdvMany(c: Context, ids: List<String>, on: Boolean) { authed(c, "/api/advcheck/setmany", JSONObject().put("ids", org.json.JSONArray(ids)).put("on", on)) }
    fun delTodo(c: Context, id: Long) { authed(c, "/api/todo/del", JSONObject().put("id", id)) } // v243
    fun addTodo(c: Context, text: String) { authed(c, "/api/todo/add", JSONObject().put("text", text)) } // v243
    fun setTodo(c: Context, id: Long, on: Boolean) { authed(c, "/api/todo/check", JSONObject().put("id", id).put("on", on)) }
}
