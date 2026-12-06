package com.nour.browser

import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : AppCompatActivity() {

    private val homeUrl = "file:///android_asset/home.html"

    private val tabs = mutableListOf<WebView>()
    private lateinit var webView: WebView
    private lateinit var addressBar: EditText
    private lateinit var progressBar: ProgressBar
    private lateinit var btnBack: Button
    private lateinit var btnForward: Button
    private lateinit var browserContainer: View
    private lateinit var fullscreenContainer: FrameLayout
    private lateinit var driveSync: GoogleDriveSync

    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingConfigCallbackId: Int? = null
    private val cloudBusy = AtomicBoolean(false)

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback
        filePathCallback = null
        if (callback == null) return@registerForActivityResult
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        callback.onReceiveValue(uris)
    }

    private val oauthConfigPickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callbackId = pendingConfigCallbackId ?: return@registerForActivityResult
        pendingConfigCallbackId = null
        val uri = if (result.resultCode == Activity.RESULT_OK) result.data?.data else null
        if (uri == null) {
            cloudBusy.set(false)
            resolveCloudJs(callbackId, JSONObject().put("ok", true).put("canceled", true))
            return@registerForActivityResult
        }
        driveSync.runAsync({
            try {
                driveSync.importConfigFromUri(uri)
                JSONObject().put("ok", true).put("configured", true)
            } finally {
                cloudBusy.set(false)
            }
        }) { response ->
            resolveCloudJs(callbackId, response)
        }
    }

    private fun resolveCloudJs(id: Int, payload: JSONObject) {
        val quoted = JSONObject.quote(payload.toString())
        runOnUiThread {
            if (!isDestroyed) {
                webView.evaluateJavascript("window.__androidCloudResolve && window.__androidCloudResolve($id, $quoted);", null)
            }
        }
    }

    inner class AndroidCloudBridge {
        @JavascriptInterface
        fun call(id: Int, action: String, payloadJson: String) {
            if (action == "config-status") {
                driveSync.runAsync({
                    JSONObject()
                        .put("ok", true)
                        .put("configured", driveSync.hasConfig())
                        .put("connected", driveSync.canAutoSync())
                }) { resolveCloudJs(id, it) }
                return
            }

            if (action == "sync") {
                if (!driveSync.canAutoSync() || !cloudBusy.compareAndSet(false, true)) {
                    resolveCloudJs(id, JSONObject().put("ok", true).put("skipped", true))
                    return
                }
                driveSync.runAsync({
                    try {
                        val snapshot = JSONObject(payloadJson)
                        driveSync.backup(snapshot, interactive = false)
                        JSONObject().put("ok", true)
                    } finally {
                        cloudBusy.set(false)
                    }
                }) { resolveCloudJs(id, it) }
                return
            }

            if (!cloudBusy.compareAndSet(false, true)) {
                resolveCloudJs(id, JSONObject().put("ok", false).put("message", "A Google Drive operation is already running."))
                return
            }

            if (action == "select-config") {
                runOnUiThread {
                    pendingConfigCallbackId = id
                    try {
                        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "*/*"
                        }
                        oauthConfigPickerLauncher.launch(intent)
                    } catch (_: Exception) {
                        pendingConfigCallbackId = null
                        cloudBusy.set(false)
                        resolveCloudJs(id, JSONObject().put("ok", false).put("message", "Could not open file picker."))
                    }
                }
                return
            }

            driveSync.runAsync({
                try {
                    when (action) {
                        "connect" -> {
                            driveSync.authorize(interactive = true)
                            var targetProfile = try {
                                JSONObject("{\"v\":$payloadJson}").optString("v", "")
                            } catch (_: Exception) {
                                ""
                            }
                            var snapshot = if (targetProfile.isNotEmpty()) driveSync.restore(targetProfile, optional = true) else null
                            if (snapshot == null) {
                                snapshot = driveSync.restoreLatest()
                                if (snapshot != null && targetProfile.isEmpty()) {
                                    targetProfile = snapshot.optString("profile", "")
                                }
                            }
                            val res = JSONObject().put("ok", true).put("vaultState", "none")
                            if (targetProfile.isNotEmpty()) res.put("profile", targetProfile)
                            if (snapshot != null) res.put("snapshot", snapshot)
                            res
                        }
                        "backup" -> {
                            val snapshot = JSONObject(payloadJson)
                            driveSync.backup(snapshot, interactive = true)
                            JSONObject().put("ok", true)
                        }
                        "restore" -> {
                            val profile = try {
                                JSONObject("{\"v\":$payloadJson}").optString("v", "")
                            } catch (_: Exception) {
                                ""
                            }
                            val snapshot = driveSync.restore(profile, optional = false)
                            JSONObject().put("ok", true).put("snapshot", snapshot).put("vaultState", "none")
                        }
                        else -> JSONObject().put("ok", false).put("message", "Invalid Google Drive operation.")
                    }
                } finally {
                    cloudBusy.set(false)
                }
            }) { resolveCloudJs(id, it) }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        driveSync = GoogleDriveSync(this)
        webView = findViewById(R.id.web_view)
        addressBar = findViewById(R.id.address_bar)
        progressBar = findViewById(R.id.progress_bar)
        btnBack = findViewById(R.id.btn_back)
        btnForward = findViewById(R.id.btn_forward)
        browserContainer = findViewById(R.id.browser_container)
        fullscreenContainer = findViewById(R.id.fullscreen_container)

        val btnHome = findViewById<Button>(R.id.btn_home)
        val btnReload = findViewById<Button>(R.id.btn_reload)

        tabs.add(webView)
        configureWebView()
        renderTabs()
        findViewById<Button>(R.id.new_tab).setOnClickListener {
            val tab = WebView(this)
            val parent = webView.parent as android.widget.LinearLayout
            parent.addView(tab, android.widget.LinearLayout.LayoutParams(-1, 0, 1f))
            tabs.add(tab)
            selectTab(tab)
            configureWebView()
            tab.loadUrl(homeUrl)
        }

        btnBack.setOnClickListener {
            if (webView.canGoBack()) webView.goBack()
        }
        btnForward.setOnClickListener {
            if (webView.canGoForward()) webView.goForward()
        }
        btnHome.setOnClickListener {
            webView.loadUrl(homeUrl)
        }
        btnReload.setOnClickListener {
            webView.reload()
        }

        addressBar.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_SEARCH || actionId == EditorInfo.IME_ACTION_DONE) {
                navigateTo(addressBar.text.toString())
                hideKeyboard()
                true
            } else {
                false
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (customView != null) {
                    exitFullscreen()
                } else if (webView.canGoBack()) {
                    webView.goBack()
                } else if (webView.url != homeUrl) {
                    webView.loadUrl(homeUrl)
                } else {
                    finish()
                }
            }
        })

        val initialUrl = intent?.dataString?.takeIf { it.startsWith("http://") || it.startsWith("https://") }
        webView.loadUrl(initialUrl ?: homeUrl)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val url = intent.dataString
        if (!url.isNullOrBlank() && (url.startsWith("http://") || url.startsWith("https://"))) {
            webView.loadUrl(url)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun selectTab(tab: WebView) {
        hideKeyboard()
        webView.visibility = View.GONE
        webView = tab
        tab.visibility = View.VISIBLE
        progressBar.visibility = View.GONE
        updateNavigationUi(tab.url)
        renderTabs()
    }

    private fun renderTabs() {
        val strip = findViewById<android.widget.LinearLayout>(R.id.tab_list)
        strip.removeAllViews()
        for ((index, tab) in tabs.withIndex()) {
            val active = tab === webView
            val label = Button(this).apply {
                text = tab.title?.take(24)?.ifBlank { null } ?: "Tab ${index + 1}"
                isAllCaps = false
                isSingleLine = true
                setTextColor(android.graphics.Color.parseColor("#153A33"))
                setBackgroundColor(if (active) 0xffc5dfd2.toInt() else android.graphics.Color.TRANSPARENT)
                setOnClickListener { selectTab(tab) }
            }
            strip.addView(label)
            if (active) {
                label.post { findViewById<android.widget.HorizontalScrollView>(R.id.tab_scroll).scrollTo(label.left, 0) }
                if (tabs.size > 1) strip.addView(Button(this).apply {
                    text = "×"
                    contentDescription = "Close tab"
                    minWidth = 0
                    minimumWidth = 0
                    setOnClickListener {
                        tabs.remove(tab)
                        selectTab(tabs[index.coerceAtMost(tabs.lastIndex)])
                        (tab.parent as android.view.ViewGroup).removeView(tab)
                        tab.destroy()
                    }
                })
            }
        }
    }

    private fun configureWebView() {
        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.allowFileAccess = true
        settings.allowContentAccess = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        settings.setSupportZoom(true)
        settings.builtInZoomControls = true
        settings.displayZoomControls = false
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true
        settings.setSupportMultipleWindows(false)
        settings.javaScriptCanOpenWindowsAutomatically = true
        settings.userAgentString = settings.userAgentString
            .replace("; wv", "")
            .replace(Regex("Version/\\d+\\.\\d+\\s+"), "")

        webView.addJavascriptInterface(AndroidCloudBridge(), "_androidCloud")

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: return false
                if (scheme == "http" || scheme == "https" || scheme == "file") {
                    return false
                }
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, uri))
                    true
                } catch (_: Exception) {
                    true
                }
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                if (view !== webView) return
                updateNavigationUi(url)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                if (view !== webView) return
                updateNavigationUi(url)
                progressBar.visibility = View.GONE
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onReceivedTitle(view: WebView?, title: String?) { renderTabs() }

            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (view !== webView) return
                if (newProgress in 1..99) {
                    progressBar.visibility = View.VISIBLE
                    progressBar.progress = newProgress
                } else {
                    progressBar.visibility = View.GONE
                }
            }

            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (customView != null) {
                    callback?.onCustomViewHidden()
                    return
                }
                customView = view
                customViewCallback = callback
                fullscreenContainer.addView(view)
                fullscreenContainer.visibility = View.VISIBLE
                browserContainer.visibility = View.GONE
                WindowInsetsControllerCompat(window, window.decorView).apply {
                    hide(WindowInsetsCompat.Type.systemBars())
                    systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                }
            }

            override fun onHideCustomView() {
                exitFullscreen()
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback
                return try {
                    val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    this@MainActivity.filePathCallback = null
                    false
                }
            }
        }

        webView.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            try {
                val request = DownloadManager.Request(Uri.parse(url))
                val fileName = URLUtil.guessFileName(url, contentDisposition, mimeType)
                request.setMimeType(mimeType)
                request.addRequestHeader("User-Agent", userAgent)
                val cookies = CookieManager.getInstance().getCookie(url)
                if (!cookies.isNullOrEmpty()) request.addRequestHeader("Cookie", cookies)
                request.setTitle(fileName)
                request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
                val dm = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
                dm.enqueue(request)
                Toast.makeText(this, "Downloading $fileName…", Toast.LENGTH_SHORT).show()
            } catch (_: Exception) {
                Toast.makeText(this, "Could not start download.", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun exitFullscreen() {
        val view = customView ?: return
        fullscreenContainer.removeView(view)
        fullscreenContainer.visibility = View.GONE
        browserContainer.visibility = View.VISIBLE
        customView = null
        customViewCallback?.onCustomViewHidden()
        customViewCallback = null
        WindowCompat.getInsetsController(window, window.decorView)
            .show(WindowInsetsCompat.Type.systemBars())
    }

    private fun updateNavigationUi(url: String?) {
        if (!addressBar.hasFocus()) {
            addressBar.setText(if (url == null || url == homeUrl) "" else url)
        }
        btnBack.isEnabled = webView.canGoBack()
        btnBack.alpha = if (btnBack.isEnabled) 1f else 0.4f
        btnForward.isEnabled = webView.canGoForward()
        btnForward.alpha = if (btnForward.isEnabled) 1f else 0.4f
    }

    private fun navigateTo(raw: String) {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return
        val target = when {
            trimmed.startsWith("http://") || trimmed.startsWith("https://") -> trimmed
            !trimmed.contains(" ") && trimmed.contains(".") -> "https://$trimmed"
            else -> "https://www.google.com/search?q=" + URLEncoder.encode(trimmed, "UTF-8")
        }
        webView.loadUrl(target)
        webView.requestFocus()
    }

    private fun hideKeyboard() {
        addressBar.clearFocus()
        val imm = getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager
        imm.hideSoftInputFromWindow(addressBar.windowToken, 0)
    }

    override fun onDestroy() {
        tabs.forEach { tab -> (tab.parent as? android.view.ViewGroup)?.removeView(tab); tab.destroy() }
        super.onDestroy()
    }
}
