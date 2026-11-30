package com.example.traceid

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.provider.ContactsContract
import android.provider.Settings
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : Activity() {
    private val green = Color.rgb(0, 255, 127)

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        val prefs = getSharedPreferences("p", Context.MODE_PRIVATE)
        Api.base = prefs.getString("server", Api.base)!!
        val pad = (16 * resources.displayMetrics.density).toInt()
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad * 2, pad, pad) }
        val scroll = ScrollView(this).apply { setBackgroundColor(Color.BLACK); addView(col) }

        fun text(t: String) = TextView(this).apply { this.text = t; setTextColor(green); typeface = Typeface.MONOSPACE; setPadding(0, pad / 2, 0, pad / 2) }
        fun button(t: String, f: () -> Unit) = Button(this).apply { this.text = t; setOnClickListener { f() } }

        val server = EditText(this).apply { setText(Api.base); setTextColor(green); typeface = Typeface.MONOSPACE; setSingleLine() }
        val consent = CheckBox(this).apply {
            text = "I agree to upload the names and numbers in my contacts to the community registry. Number owners can opt out."
            setTextColor(green); isChecked = prefs.getBoolean("consent", false)
        }
        val status = text("> ready")

        col.addView(text("TRACE//ID"))
        col.addView(text("Server URL"))
        col.addView(server)
        col.addView(consent)
        col.addView(button("1. ALLOW PERMISSIONS") {
            requestPermissions(arrayOf(Manifest.permission.READ_PHONE_STATE, Manifest.permission.READ_CALL_LOG, Manifest.permission.READ_CONTACTS), 1)
            if (!Settings.canDrawOverlays(this))
                startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
        })
        col.addView(button("2. SAVE & ENABLE CALLER ID") {
            Api.base = server.text.toString().trim().trimEnd('/')
            prefs.edit().putString("server", Api.base).putBoolean("consent", consent.isChecked).apply()
            status.text = "> saved. unknown callers will now show a popup."
        })
        col.addView(button("3. SYNC MY CONTACTS") {
            if (!consent.isChecked) { status.text = "> tick the consent box first"; return@button }
            if (checkSelfPermission(Manifest.permission.READ_CONTACTS) != 0) { status.text = "> allow contacts permission first"; return@button }
            Api.base = server.text.toString().trim().trimEnd('/')
            status.text = "> uploading..."
            Thread {
                val all = JSONArray()
                contentResolver.query(ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                    arrayOf(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER),
                    null, null, null)?.use { c ->
                    while (c.moveToNext()) all.put(JSONObject().put("name", c.getString(0)).put("number", c.getString(1)))
                }
                var added = 0; var i = 0
                while (i < all.length()) {
                    val chunk = JSONArray(); for (k in i until minOf(i + 3000, all.length())) chunk.put(all.get(k))
                    val r = Api.request("POST", "/api/import", JSONObject().put("contacts", chunk).put("consent", true).toString())
                    added += r?.optInt("added", 0) ?: 0; i += 3000
                }
                runOnUiThread { status.text = "> done. ${all.length()} contacts read, $added added." }
            }.start()
        })
        col.addView(status)
        setContentView(scroll)
    }
}
