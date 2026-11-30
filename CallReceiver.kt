package com.example.traceid

import android.content.*
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.ContactsContract
import android.provider.Settings
import android.telephony.TelephonyManager
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.TextView
import org.json.JSONObject

class CallReceiver : BroadcastReceiver() {
    companion object { var view: View? = null }

    override fun onReceive(ctx: Context, i: Intent) {
        if (i.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return
        if (i.getStringExtra(TelephonyManager.EXTRA_STATE) == TelephonyManager.EXTRA_STATE_RINGING) {
            val num = i.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER) ?: return
            if (!Settings.canDrawOverlays(ctx) || isSaved(ctx, num)) return
            val app = ctx.applicationContext
            Api.base = app.getSharedPreferences("p", 0).getString("server", Api.base)!!
            val pending = goAsync()
            Thread {
                val r = Api.request("GET", "/api/lookup?number=" + Uri.encode(num))
                Handler(Looper.getMainLooper()).post { show(app, num, r); pending.finish() }
            }.start()
        } else hide(ctx.applicationContext)
    }

    private fun isSaved(ctx: Context, num: String): Boolean = try {
        val u = Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(num))
        ctx.contentResolver.query(u, arrayOf(ContactsContract.PhoneLookup._ID), null, null, null)?.use { it.count > 0 } ?: false
    } catch (e: Exception) { false }

    private fun show(ctx: Context, num: String, r: JSONObject?) {
        hide(ctx)
        val names = r?.optJSONArray("community_names")
        val name = r?.optString("registry_name")?.takeIf { it.isNotEmpty() && it != "null" }
            ?: names?.optJSONObject(0)?.optString("name") ?: "Unknown caller"
        val spam = r?.optInt("spam_reports", 0) ?: 0
        val tv = TextView(ctx).apply {
            text = "$name\n$num" + (if (spam > 0) "\nSPAM REPORTS: $spam" else "")
            setTextColor(if (spam > 0) Color.RED else Color.rgb(0, 255, 127))
            setBackgroundColor(Color.BLACK); typeface = Typeface.MONOSPACE; textSize = 18f; setPadding(40, 60, 40, 40)
        }
        val lp = WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL, PixelFormat.TRANSLUCENT)
            .apply { gravity = Gravity.TOP }
        (ctx.getSystemService(Context.WINDOW_SERVICE) as WindowManager).addView(tv, lp)
        view = tv
        Handler(Looper.getMainLooper()).postDelayed({ hide(ctx) }, 30000)
    }

    private fun hide(ctx: Context) {
        view?.let { try { (ctx.getSystemService(Context.WINDOW_SERVICE) as WindowManager).removeView(it) } catch (e: Exception) {} }
        view = null
    }
}
