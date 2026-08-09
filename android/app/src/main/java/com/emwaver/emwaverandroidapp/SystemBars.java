/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp;

import android.app.Activity;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

/**
 * Keeps content clear of the status and navigation bars.
 *
 * From Android 15, an app targeting SDK 35 is edge-to-edge with no opt-out: the
 * window extends under the system bars and {@code android:statusBarColor} is
 * ignored. This app reached targetSdk 35 without that migration, so every
 * destination drew its first pixel underneath the status bar — which is what cut
 * the connection card in half on Home and Sub-GHz.
 *
 * <h3>Why these listeners go on the leaves, not the activity root</h3>
 *
 * Setting a listener on a ViewGroup <b>replaces</b> its inset dispatch rather
 * than adding to it: {@code ViewGroup.onApplyWindowInsets} is what walks the
 * children, and it is not called once a listener is attached. A single listener
 * on the {@code DrawerLayout} root would therefore fix the content and silently
 * starve the drawer and the bottom bar of the insets they need. So each view
 * that must react gets its own listener, and the groups above them are left to
 * dispatch normally.
 *
 * <h3>Why this cannot double-pad</h3>
 *
 * The values come from the insets <i>as dispatched to that view</i>, not from
 * the window. If something above it — AppCompat's decor ActionBar, say — has
 * already consumed the top inset, the view is handed zero and adds nothing. The
 * padding applied is whatever is still unconsumed at that point in the tree,
 * which is exactly the amount that would otherwise sit under a system bar.
 */
public final class SystemBars {

    private static final String TAG = "SystemBarsInsets";

    /**
     * The top inset as most recently <i>dispatched</i> to the view passed to
     * {@link #padTopAndSides(View)}. {@code -1} until the first dispatch.
     *
     * <p>Only read by {@link #logInsetDiagnosis(Activity, View)}. It exists because
     * the difference between this and the window's own insets is the whole bug:
     * see that method.
     */
    private static volatile int lastDispatchedTop = -1;

    private SystemBars() {
    }

    /**
     * DIAGNOSTIC — delete once the status bar overlap is fixed and confirmed.
     *
     * <p>Prints the three numbers that decide the fix, because the cause cannot be
     * read off the source: AppCompat's {@code ActionBarOverlayLayout} consumes the
     * insets unconditionally on every version we can use, so what reaches our views
     * is a runtime fact rather than a code path.
     *
     * <ul>
     *   <li><b>dispatchedTop</b> — what {@link #padTopAndSides(View)} was handed.
     *       Expected 0; that is why it pads nothing.
     *   <li><b>rootTop</b> — the window's real status bar inset, which is not
     *       subject to consumption. Expected the true bar height.
     *   <li><b>actionBarTopMargin</b> — the margin AppCompat put on its own
     *       ActionBar container, taken from the <i>legacy</i>
     *       {@code getSystemWindowInsetTop()}. <b>This is the deciding number.</b>
     *       If it is 0 while rootTop is not, the legacy path is returning nothing
     *       under mandatory edge-to-edge, and the ActionBar is sitting under the
     *       status bar along with everything else.
     * </ul>
     */
    public static void logInsetDiagnosis(Activity activity, View paddedView) {
        WindowInsetsCompat root = ViewCompat.getRootWindowInsets(paddedView);
        int rootTop = root == null ? -1 : root.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()).top;

        int actionBarTopMargin = -1;
        View actionBarContainer = activity.findViewById(androidx.appcompat.R.id.action_bar_container);
        if (actionBarContainer != null
                && actionBarContainer.getLayoutParams() instanceof ViewGroup.MarginLayoutParams) {
            actionBarTopMargin =
                    ((ViewGroup.MarginLayoutParams) actionBarContainer.getLayoutParams()).topMargin;
        }

        Log.i(TAG, "dispatchedTop=" + lastDispatchedTop
                + " rootTop=" + rootTop
                + " actionBarTopMargin=" + actionBarTopMargin
                + " actionBarContainerPresent=" + (actionBarContainer != null)
                + " paddedViewPaddingTop=" + paddedView.getPaddingTop());
    }

    /**
     * Pads {@code view} clear of the status bar and of anything intruding from
     * the sides — the navigation bar in landscape, and a display cutout.
     * The view's existing padding is preserved and added to, not replaced.
     */
    public static void padTopAndSides(View view) {
        final int left = view.getPaddingLeft();
        final int top = view.getPaddingTop();
        final int right = view.getPaddingRight();
        final int bottom = view.getPaddingBottom();

        ViewCompat.setOnApplyWindowInsetsListener(view, (v, windowInsets) -> {
            Insets bars = barsAndCutout(windowInsets);
            lastDispatchedTop = bars.top; // diagnostic only — see logInsetDiagnosis
            v.setPadding(left + bars.left, top + bars.top, right + bars.right, bottom);
            return windowInsets;
        });
    }

    /**
     * Pads {@code view} clear of anything intruding from the sides only, leaving
     * the top alone.
     *
     * <p>For a view that sits <i>below</i> something already padded for the status
     * bar — the NavHost under the Toolbar. Taking the top inset again here would
     * push the content down by the status bar height a second time, which is the
     * double-padding the leaf-listener design otherwise avoids by construction.
     */
    public static void padSides(View view) {
        final int left = view.getPaddingLeft();
        final int top = view.getPaddingTop();
        final int right = view.getPaddingRight();
        final int bottom = view.getPaddingBottom();

        ViewCompat.setOnApplyWindowInsetsListener(view, (v, windowInsets) -> {
            Insets bars = barsAndCutout(windowInsets);
            v.setPadding(left + bars.left, top, right + bars.right, bottom);
            return windowInsets;
        });
    }

    /**
     * Pads {@code view} clear of the navigation bar. Intended for a bottom bar,
     * whose background should keep running behind the gesture pill while its
     * content sits above it — hence padding on the bar rather than a margin.
     */
    public static void padBottom(View view) {
        final int left = view.getPaddingLeft();
        final int top = view.getPaddingTop();
        final int right = view.getPaddingRight();
        final int bottom = view.getPaddingBottom();

        ViewCompat.setOnApplyWindowInsetsListener(view, (v, windowInsets) -> {
            Insets bars = barsAndCutout(windowInsets);
            v.setPadding(left, top, right, bottom + bars.bottom);
            return windowInsets;
        });
    }

    /**
     * Pads {@code view} clear of every system bar at once, for a screen that is
     * a single scrolling surface rather than a content area plus a bottom bar.
     */
    public static void padAllSides(View view) {
        final int left = view.getPaddingLeft();
        final int top = view.getPaddingTop();
        final int right = view.getPaddingRight();
        final int bottom = view.getPaddingBottom();

        ViewCompat.setOnApplyWindowInsetsListener(view, (v, windowInsets) -> {
            Insets bars = barsAndCutout(windowInsets);
            v.setPadding(left + bars.left, top + bars.top, right + bars.right, bottom + bars.bottom);
            return windowInsets;
        });
    }

    /**
     * The cutout is unioned in because on a landscape notch the bar insets alone
     * do not describe the unusable strip, and content padded only for the bars
     * still lands under it.
     */
    private static Insets barsAndCutout(WindowInsetsCompat windowInsets) {
        return windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
    }
}
