/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * SPDX-License-Identifier: MIT
 */

package com.emwaver.emwaverandroidapp;

import java.io.UnsupportedEncodingException;
import java.net.URLEncoder;
import java.util.Locale;

/**
 * Navigation, sign-in, and appearance rules shared across the Android thin shell.
 * Mirrors ios/EMWaver/Shell/ShellConfig.swift.
 */
public final class ShellConfig {
    private ShellConfig() {}

    public static final String START_URL = "https://emwaver.ai/lib/emwaver/";
    public static final String APP_DOMAIN = "emwaver.ai";

    /** Paths on emwaver.ai that stay inside the app WebView. Everything else opens externally. */
    public static final String[] IN_APP_PREFIXES = {
        "/lib/", "/learn", "/app/", "/api/", "/fw/"
    };

    /** Native sign-in runs in a Chrome Custom Tab and returns via emwaver-android://signed-in?code=... */
    public static final String SIGN_IN_URL = "https://emwaver.ai/signin?native=android";
    public static final String CALLBACK_SCHEME = "emwaver-android";
    public static final String CALLBACK_HOST = "signed-in";
    public static final String REDEEM_BASE_URL = "https://emwaver.ai/api/auth/redeem";

    public static final String USER_AGENT_PREFIX = "EMWaverAndroidApp/";

    public static boolean isAppHost(String host) {
        if (host == null || host.isEmpty()) return false;
        String h = host.toLowerCase(Locale.ROOT);
        return h.equals(APP_DOMAIN) || h.endsWith("." + APP_DOMAIN);
    }

    public static boolean isInAppPath(String path) {
        if (path == null || path.isEmpty()) return false;
        for (String prefix : IN_APP_PREFIXES) {
            if (path.startsWith(prefix)) return true;
        }
        return false;
    }

    public static boolean isSignInPath(String path) {
        if (path == null) return false;
        String clean = path.endsWith("/") && path.length() > 1
            ? path.substring(0, path.length() - 1)
            : path;
        return clean.equals("/signin") || clean.equals("/login");
    }

    public static boolean isRedeemPath(String path) {
        return "/api/auth/redeem".equals(path);
    }

    public static String redeemUrl(String code) {
        if (code == null || code.isEmpty()) return null;
        try {
            String encoded = URLEncoder.encode(code, "UTF-8");
            String next = URLEncoder.encode("/lib/emwaver/", "UTF-8");
            return REDEEM_BASE_URL + "?code=" + encoded + "&next=" + next;
        } catch (UnsupportedEncodingException e) {
            throw new IllegalStateException("UTF-8 unavailable", e);
        }
    }

    public static String userAgentSuffix(String versionName) {
        String safe = versionName == null ? "0" : versionName.replaceAll("[^A-Za-z0-9._-]", "");
        return USER_AGENT_PREFIX + (safe.isEmpty() ? "0" : safe);
    }
}
