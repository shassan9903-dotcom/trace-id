package com.example.traceid

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object Api {
    // 10.0.2.2 = your PC when using the Android emulator. Use https://your-domain on a real phone.
    var base = "http://10.0.2.2:3000"

    fun request(method: String, path: String, body: String? = null): JSONObject? = try {
        val c = URL(base + path).openConnection() as HttpURLConnection
        c.requestMethod = method; c.connectTimeout = 8000; c.readTimeout = 20000
        if (body != null) {
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.outputStream.use { it.write(body.toByteArray()) }
        }
        val s = (if (c.responseCode < 400) c.inputStream else c.errorStream).bufferedReader().readText()
        JSONObject(s)
    } catch (e: Exception) { null }
}
