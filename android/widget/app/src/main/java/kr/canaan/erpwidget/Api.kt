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

    private fun call(path: String, body: JSONObject, token: String?): JSONObject {
        val con = URL(HOST + path).openConnection() as HttpURLConnection
        con.requestMethod = "POST"; con.connectTimeout = 10000; con.readTimeout = 15000; con.doOutput = true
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
    fun setTodo(c: Context, id: Long, on: Boolean) { authed(c, "/api/todo/check", JSONObject().put("id", id).put("on", on)) }
}
