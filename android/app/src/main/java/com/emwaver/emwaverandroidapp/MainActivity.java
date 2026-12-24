/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * SPDX-License-Identifier: MIT
 */

package com.emwaver.emwaverandroidapp;

import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.hardware.usb.UsbManager;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.util.Arrays;
import java.util.HashSet;

/**
 * Thin WebView shell around https://emwaver.ai/lib/emwaver/ with:
 *   - Native android.media.midi bridge (Web MIDI polyfill) with UsbManager permission prompts
 *   - Native android.hardware.usb bridge (WebUSB DFU polyfill for STM32 ROM DFU)
 *   - Chrome Custom Tab sign-in returning via emwaver-android://signed-in?code=...
 *   - External pages (home, pricing, blog, external sites) in Chrome Custom Tabs
 * Mirrors ios/EMWaver/Shell/WebShellCoordinator.swift.
 */
public class MainActivity extends AppCompatActivity {
    private WebView webView;
    private MidiBridge midiBridge;
    private UsbDfuBridge usbDfuBridge;
    private ValueCallback<Uri[]> fileCallback;
    private String polyfillSource;
    private String usbPolyfillSource;

    private final ActivityResultLauncher<Intent> filePicker = registerForActivityResult(
        new ActivityResultContracts.StartActivityForResult(),
        result -> {
            if (fileCallback == null) return;
            Uri[] out = null;
            if (result.getResultCode() == RESULT_OK && result.getData() != null) {
                Intent data = result.getData();
                if (data.getClipData() != null) {
                    int n = data.getClipData().getItemCount();
                    out = new Uri[n];
                    for (int i = 0; i < n; i++) out[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    out = new Uri[] { data.getData() };
                }
            }
            fileCallback.onReceiveValue(out);
            fileCallback = null;
        }
    );

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        applySystemBars();

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(backgroundColor());

        webView = new WebView(this);
        webView.setBackgroundColor(backgroundColor());
        root.addView(webView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));
        setContentView(root);

        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets sys = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.ime());
            v.setPadding(sys.left, sys.top, sys.right, sys.bottom);
            return insets;
        });

        configureWebView();

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                }
            }
        });

        if (handleAuthIntent(getIntent())) {
            return;
        }
        webView.loadUrl(ShellConfig.START_URL);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleAuthIntent(intent);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applySystemBars();
        if (webView != null) webView.setBackgroundColor(backgroundColor());
    }

    private void reportTelemetry(final String kind, final String name, final String msg) {
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL("https://" + ShellConfig.APP_DOMAIN + "/api/telemetry");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(5000);
                conn.setReadTimeout(5000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("User-Agent", ShellConfig.userAgentSuffix(BuildConfig.VERSION_NAME));
                JSONObject body = new JSONObject();
                body.put("kind", kind);
                body.put("name", name);
                body.put("msg", msg != null && msg.length() > 500 ? msg.substring(0, 500) : (msg != null ? msg : ""));
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }
                conn.getResponseCode();
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        }, "emw-telemetry").start();
    }

    @Override
    protected void onDestroy() {
        if (midiBridge != null) {
            midiBridge.destroy();
            midiBridge = null;
        }
        if (usbDfuBridge != null) {
            usbDfuBridge.destroy();
            usbDfuBridge = null;
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView() {
        polyfillSource = MidiPolyfill.source(BuildConfig.VERSION_NAME);
        usbPolyfillSource = UsbPolyfill.source();

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, false);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setUserAgentString(
            settings.getUserAgentString() + " " + ShellConfig.userAgentSuffix(BuildConfig.VERSION_NAME)
        );
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);

        midiBridge = new MidiBridge(this, webView);
        usbDfuBridge = new UsbDfuBridge(this, webView);
        webView.addJavascriptInterface(midiBridge, "EMWaverMidi");
        webView.addJavascriptInterface(usbDfuBridge, "EMWaverUsb");
        webView.addJavascriptInterface(new NativeBridge(), "EMWaverNativeBridge");

        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            HashSet<String> allowedOrigins = new HashSet<>(
                Arrays.asList("https://" + ShellConfig.APP_DOMAIN, "https://*." + ShellConfig.APP_DOMAIN)
            );
            WebViewCompat.addDocumentStartJavaScript(webView, polyfillSource, allowedOrigins);
            WebViewCompat.addDocumentStartJavaScript(webView, usbPolyfillSource, allowedOrigins);
        }

        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            if (url != null) openExternally(Uri.parse(url));
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try {
                    filePicker.launch(params.createIntent());
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    Toast.makeText(MainActivity.this, "No file picker available", Toast.LENGTH_SHORT).show();
                    return false;
                }
                return true;
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                if (url != null) {
                    Uri uri = Uri.parse(url);
                    if ("https".equalsIgnoreCase(uri.getScheme()) && ShellConfig.isAppHost(uri.getHost())) {
                        view.evaluateJavascript(polyfillSource, null);
                        view.evaluateJavascript(usbPolyfillSource, null);
                    }
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();

                if (ShellConfig.CALLBACK_SCHEME.equals(scheme)) {
                    handleCallback(uri);
                    return true;
                }
                if ("about".equals(scheme) || "blob".equals(scheme) || "data".equals(scheme)) {
                    return false;
                }
                if (!"https".equals(scheme) && !"http".equals(scheme)) {
                    openSystem(uri);
                    return true;
                }
                if (!request.isForMainFrame()) {
                    return false;
                }
                String host = uri.getHost();
                String path = uri.getPath() == null ? "/" : uri.getPath();

                if (ShellConfig.isAppHost(host) && ShellConfig.isRedeemPath(path)) {
                    return false;
                }
                if (ShellConfig.isAppHost(host) && ShellConfig.isSignInPath(path)) {
                    openCustomTab(Uri.parse(ShellConfig.SIGN_IN_URL));
                    return true;
                }
                if (!ShellConfig.isAppHost(host) || !ShellConfig.isInAppPath(path)) {
                    openCustomTab(uri);
                    return true;
                }
                return false;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    String desc = error.getDescription() != null ? error.getDescription().toString() : "Offline";
                    reportTelemetry("native", "android_load_fail", error.getErrorCode() + ": " + desc);
                    showOfflinePage(desc);
                }
            }
        });
    }

    private boolean handleAuthIntent(Intent intent) {
        if (intent == null) return false;
        if (UsbManager.ACTION_USB_DEVICE_ATTACHED.equals(intent.getAction())) {
            if (midiBridge != null) midiBridge.onUsbAttached();
            return false;
        }
        if (intent.getData() == null) return false;
        Uri data = intent.getData();
        if (ShellConfig.CALLBACK_SCHEME.equalsIgnoreCase(data.getScheme())) {
            handleCallback(data);
            return true;
        }
        return false;
    }

    private void handleCallback(Uri uri) {
        if (ShellConfig.CALLBACK_HOST.equalsIgnoreCase(uri.getHost())) {
            String code = uri.getQueryParameter("code");
            String redeem = ShellConfig.redeemUrl(code);
            if (redeem != null && webView != null) {
                webView.loadUrl(redeem);
                return;
            }
        }
        String err = uri.getQueryParameter("error");
        if (err != null && !err.isEmpty()) {
            Toast.makeText(this, "Sign-in failed: " + err, Toast.LENGTH_LONG).show();
        }
    }

    private void openExternally(Uri uri) {
        String s = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
        if ("http".equals(s) || "https".equals(s)) {
            openCustomTab(uri);
        } else {
            openSystem(uri);
        }
    }

    private void openCustomTab(Uri uri) {
        try {
            new CustomTabsIntent.Builder().build().launchUrl(this, uri);
        } catch (ActivityNotFoundException e) {
            openSystem(uri);
        }
    }

    private void openSystem(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException ignored) {}
    }

    private void showOfflinePage(String message) {
        boolean dark = isDarkMode();
        String bg = dark ? "#0d1117" : "#f6f7f8";
        String fg = dark ? "#e6ecf2" : "#161b22";
        String dim = dark ? "#9aa8b7" : "#4f5a66";
        String btnBg = dark ? "#7ca0bf" : "#3f5d78";
        String btnFg = dark ? "#0d1117" : "#f7f9fb";
        String safeMsg = message.replace("&", "&amp;").replace("<", "&lt;");
        String html = "<!doctype html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'>"
            + "<style>html,body{height:100%;margin:0;background:" + bg + ";color:" + fg
            + ";font:16px/1.5 system-ui,sans-serif}body{display:grid;place-items:center;padding:24px;text-align:center}"
            + "p{color:" + dim + "}a{display:inline-block;margin-top:16px;padding:10px 20px;border-radius:8px;"
            + "background:" + btnBg + ";color:" + btnFg + ";text-decoration:none;font-weight:600}</style></head>"
            + "<body><div><h2>EMWaver can't reach emwaver.ai</h2><p>" + safeMsg
            + "</p><a href='" + ShellConfig.START_URL + "'>Try again</a></div></body></html>";
        webView.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
    }

    private void applySystemBars() {
        WindowInsetsControllerCompat ctrl = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (ctrl != null) {
            boolean light = !isDarkMode();
            ctrl.setAppearanceLightStatusBars(light);
            ctrl.setAppearanceLightNavigationBars(light);
        }
    }

    private int backgroundColor() {
        return ContextCompat.getColor(this, isDarkMode() ? R.color.emw_bg_dark : R.color.emw_bg_light);
    }

    private boolean isDarkMode() {
        int mask = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mask == Configuration.UI_MODE_NIGHT_YES;
    }

    private final class NativeBridge {
        @JavascriptInterface
        public void signIn(String next) {
            runOnUiThread(() -> openCustomTab(Uri.parse(ShellConfig.SIGN_IN_URL)));
        }

        @JavascriptInterface
        public void openExternal(String url) {
            if (url == null || url.isEmpty()) return;
            runOnUiThread(() -> openExternally(Uri.parse(url)));
        }
    }
}
