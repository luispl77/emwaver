/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.ui;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.RadialGradient;
import android.graphics.Rect;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;

import com.emwaver.emwaverandroidapp.R;

/**
 * The app background: a vertical paper gradient, two corner glows, and a faint
 * measurement graticule over the top.
 *
 * <p>This is the same background emwaver.ai draws — {@code --body-gradient} plus
 * {@code --body-glow-1/2} plus the grid from {@code docs-mode::after} in
 * {@code web/app/globals.css}. It is the single element that most makes the app
 * and the site read as one product, and it is why the screens can be built out
 * of translucent 5% cards: they are floating on something, not on flat grey.
 *
 * <p>Drawn in code rather than declared as a drawable resource because the grid
 * has to tile and Android cannot tile a shape — only a bitmap. Generating a
 * bitmap would bake in one density; drawing lines costs about forty
 * {@code drawLine} calls for a phone screen, once, on a background that is not
 * invalidated.
 *
 * <p>Installed on the window in {@code MainActivity} rather than set as
 * {@code android:windowBackground} in the theme, because the theme's window
 * background is also the starting window — painted by the system before any of
 * our code runs, when a gradient would only slow the cold start. The theme keeps
 * a flat {@code emw_paper} for that; this replaces it once there is an Activity.
 */
public final class GraticuleDrawable extends Drawable {

    private final Paint gradientPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint glowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint gridPaint = new Paint();

    private final int paper;
    private final int paperDeep;
    private final int glowAqua;
    private final int glowSky;
    private final float cellPx;

    public GraticuleDrawable(@NonNull Context context) {
        paper = ContextCompat.getColor(context, R.color.emw_paper);
        paperDeep = ContextCompat.getColor(context, R.color.emw_paper_deep);
        glowAqua = ContextCompat.getColor(context, R.color.emw_glow_aqua);
        glowSky = ContextCompat.getColor(context, R.color.emw_glow_sky);

        // getDimension already resolves the dp to pixels at the current density.
        cellPx = context.getResources().getDimension(R.dimen.emw_grid_cell);

        gridPaint.setColor(ContextCompat.getColor(context, R.color.emw_grid));
        gridPaint.setStrokeWidth(
                Math.max(1f, context.getResources().getDisplayMetrics().density * 0.5f));
    }

    @Override
    protected void onBoundsChange(@NonNull Rect bounds) {
        super.onBoundsChange(bounds);
        if (bounds.width() <= 0 || bounds.height() <= 0) {
            return;
        }
        // --body-gradient: paper at the top, deeper toward the bottom.
        gradientPaint.setShader(new LinearGradient(
                0, bounds.top, 0, bounds.bottom,
                new int[]{paper, paper, paperDeep},
                new float[]{0f, 0.6f, 1f},
                Shader.TileMode.CLAMP));
    }

    @Override
    public void draw(@NonNull Canvas canvas) {
        final Rect b = getBounds();
        if (b.width() <= 0 || b.height() <= 0) {
            return;
        }

        canvas.drawRect(b, gradientPaint);

        // Two offset radials, as on the site: azure from the top left, cyan from
        // the upper right. Radii are a fraction of the width so the shape holds
        // from a phone to a tablet.
        drawGlow(canvas, b.left + b.width() * 0.15f, b.top, b.width() * 1.5f, glowAqua);
        drawGlow(canvas, b.left + b.width() * 0.85f, b.top + b.height() * 0.18f,
                b.width() * 1.2f, glowSky);

        // The graticule. Half-pixel offsets keep a 1px line from straddling two
        // device pixels and rendering as a 2px smear.
        for (float x = b.left; x <= b.right; x += cellPx) {
            canvas.drawLine(x + 0.5f, b.top, x + 0.5f, b.bottom, gridPaint);
        }
        for (float y = b.top; y <= b.bottom; y += cellPx) {
            canvas.drawLine(b.left, y + 0.5f, b.right, y + 0.5f, gridPaint);
        }
    }

    private void drawGlow(Canvas canvas, float cx, float cy, float radius, int color) {
        if (radius <= 0f) {
            return;
        }
        glowPaint.setShader(new RadialGradient(
                cx, cy, radius,
                new int[]{color, Color.TRANSPARENT},
                new float[]{0f, 1f},
                Shader.TileMode.CLAMP));
        canvas.drawRect(getBounds(), glowPaint);
    }

    @Override
    public void setAlpha(int alpha) {
        // Fixed background; alpha is baked into the token colours.
    }

    @Override
    public void setColorFilter(@Nullable ColorFilter colorFilter) {
        // Intentionally not supported.
    }

    @Override
    public int getOpacity() {
        return PixelFormat.OPAQUE;
    }
}
