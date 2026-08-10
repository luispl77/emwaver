/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.ui.remotes;

import android.content.Context;
import android.util.AttributeSet;

import androidx.annotation.Nullable;

import com.google.android.material.card.MaterialCardView;

/**
 * A card that is as tall as it is wide.
 *
 * The key grid is square on every client — irwaver's {@code ButtonGridAdapter}
 * computed it as {@code (screenWidth - spacing) / columns}, and the iOS grid uses
 * {@code .aspectRatio(1, contentMode: .fit)}. Doing it in {@code onMeasure}
 * rather than by arithmetic keeps it true where the arithmetic quietly is not:
 * the reference's formula assumes the grid spans the screen, so it is wrong under
 * split screen, on a tablet, inside this fragment's card padding, and the moment
 * anyone changes GRID_COLUMNS.
 *
 * The width the parent hands down is already the cell width with margins
 * removed, so reusing that spec for height is exactly the square the layout
 * manager intended.
 */
public class SquareCardView extends MaterialCardView {

    public SquareCardView(Context context) {
        super(context);
    }

    public SquareCardView(Context context, @Nullable AttributeSet attrs) {
        super(context, attrs);
    }

    public SquareCardView(Context context, @Nullable AttributeSet attrs, int defStyleAttr) {
        super(context, attrs, defStyleAttr);
    }

    @Override
    protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
        super.onMeasure(widthMeasureSpec, widthMeasureSpec);
    }
}
