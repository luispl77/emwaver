/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.ui.remotes;

import android.content.Context;
import android.content.res.ColorStateList;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.ColorUtils;
import androidx.recyclerview.widget.RecyclerView;

import com.emwaver.emwaverandroidapp.R;
import com.emwaver.emwaverandroidapp.remotes.KeyColor;
import com.emwaver.emwaverandroidapp.remotes.Remote;


import java.util.ArrayList;
import java.util.List;

/**
 * The key grid.
 *
 * The layout is the original buttons screen's, unchanged. What a tap carries is
 * a key rather than a script, and a key is now coloured from its name — see
 * {@link KeyColor} and {@code docs/ir-key-colors.md}.
 */
public class RemoteKeyAdapter extends RecyclerView.Adapter<RemoteKeyAdapter.KeyViewHolder> {

    public interface OnKeyClickListener {
        void onKeyClick(int position, Remote.Key key);
    }

    public interface OnKeyLongClickListener {
        boolean onKeyLongClick(int position, Remote.Key key);
    }

    private List<Remote.Key> keys;
    private OnKeyClickListener clickListener;
    private OnKeyLongClickListener longClickListener;

    public RemoteKeyAdapter(List<Remote.Key> keys) {
        this.keys = keys != null ? keys : new ArrayList<>();
    }

    public void setOnKeyClickListener(OnKeyClickListener listener) {
        this.clickListener = listener;
    }

    public void setOnKeyLongClickListener(OnKeyLongClickListener listener) {
        this.longClickListener = listener;
    }

    public void updateKeys(List<Remote.Key> newKeys) {
        this.keys = newKeys != null ? newKeys : new ArrayList<>();
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public KeyViewHolder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View view = LayoutInflater.from(parent.getContext())
                .inflate(R.layout.item_remote_button, parent, false);
        return new KeyViewHolder(view);
    }

    @Override
    public void onBindViewHolder(@NonNull KeyViewHolder holder, int position) {
        Remote.Key key = keys.get(position);
        holder.label.setText(key.name);
        paint(holder, key);

        holder.card.setOnClickListener(v -> {
            if (clickListener != null) {
                clickListener.onKeyClick(holder.getAdapterPosition(), key);
            }
        });

        holder.card.setOnLongClickListener(v -> longClickListener != null
                && longClickListener.onKeyLongClick(holder.getAdapterPosition(), key));
    }

    @Override
    public int getItemCount() {
        return keys.size();
    }

    /**
     * Fill and label a key.
     *
     * An explicit colour the user chose wins over the name rule — that is a
     * decision, not a guess. Otherwise the name decides, per
     * {@code docs/ir-key-colors.md}.
     *
     * <p>A coloured key is now a <em>tint</em>: a 12% wash of its hue, a 30%
     * hairline of the same hue, and the hue itself as the label. It used to be a
     * saturated fill with black-or-white text computed on top, which on a dark
     * grid meant ten solid blocks of colour — a remote that looked like a
     * children's toy rather than an instrument, and the loudest thing on any
     * screen in the app. The tint keeps every key legible against the same
     * background and still tells POWER from CHANNEL at a glance.
     *
     * <p><b>Every path here sets fill, stroke and label</b>, including the
     * uncoloured one. Views are recycled, so the original's "only touch the
     * button when it is red or green" left a recycled POWER button still red
     * behind the next key that scrolled into its place.
     */
    private static void paint(KeyViewHolder holder, Remote.Key key) {
        Context context = holder.card.getContext();
        Integer hue = explicitFill(context, key.color);
        if (hue == null) {
            hue = fillFor(context, KeyColor.of(key.name));
        }

        final int fill;
        final int stroke;
        final int ink;
        if (hue != null) {
            fill = ColorUtils.setAlphaComponent(hue, TINT_ALPHA);
            stroke = ColorUtils.setAlphaComponent(hue, STROKE_ALPHA);
            ink = hue;
        } else {
            // The uncoloured key — digits, navigation, transport, and anything
            // unrecognised. Two thirds of a remote, and deliberately plain.
            fill = ContextCompat.getColor(context, R.color.emw_surface);
            stroke = ContextCompat.getColor(context, R.color.emw_line);
            ink = ContextCompat.getColor(context, R.color.emw_ink);
        }

        holder.card.setCardBackgroundColor(fill);
        holder.card.setStrokeColor(stroke);
        holder.label.setTextColor(ink);

        // The marker is tinted with the label so it stays legible whatever the
        // key turned out to be.
        holder.rawIcon.setVisibility(key.isRaw() ? View.VISIBLE : View.GONE);
        holder.rawIcon.setImageTintList(ColorStateList.valueOf(ink));
    }

    /** The two colours the old per-key dialog could set, and still can. */
    private static Integer explicitFill(Context context, String color) {
        if ("red".equals(color)) {
            return ContextCompat.getColor(context, R.color.keyPower);
        }
        if ("green".equals(color)) {
            return ContextCompat.getColor(context, R.color.keyConfirm);
        }
        return null;
    }

    /** Null means "no fill" — the outlined style the button already has. */
    private static Integer fillFor(Context context, KeyColor.Token token) {
        switch (token) {
            case POWER: return ContextCompat.getColor(context, R.color.keyPower);
            case RECORD: return ContextCompat.getColor(context, R.color.keyRecord);
            case MUTE: return ContextCompat.getColor(context, R.color.keyMute);
            case VOLUME: return ContextCompat.getColor(context, R.color.keyVolume);
            case CHANNEL: return ContextCompat.getColor(context, R.color.keyChannel);
            case CONFIRM: return ContextCompat.getColor(context, R.color.keyConfirm);
            case TELETEXT_RED: return ContextCompat.getColor(context, R.color.keyTeletextRed);
            case TELETEXT_GREEN: return ContextCompat.getColor(context, R.color.keyTeletextGreen);
            case TELETEXT_YELLOW: return ContextCompat.getColor(context, R.color.keyTeletextYellow);
            case TELETEXT_BLUE: return ContextCompat.getColor(context, R.color.keyTeletextBlue);
            default: return null;
        }
    }

    /**
     * The two alphas the whole design is built from: a 12% wash and a 30%
     * hairline, matching {@code emw_*_tint} and {@code emw_*_border} in
     * values/tokens.xml. Derived here rather than tabulated as thirty colour
     * resources, because the key hues are a list that grows.
     */
    private static final int TINT_ALPHA = 31;    // 0.12 × 255
    private static final int STROKE_ALPHA = 77;  // 0.30 × 255

    static class KeyViewHolder extends RecyclerView.ViewHolder {
        final SquareCardView card;
        final TextView label;
        final ImageView rawIcon;

        KeyViewHolder(View itemView) {
            super(itemView);
            this.card = itemView.findViewById(R.id.remote_button_card);
            this.label = itemView.findViewById(R.id.remote_button);
            this.rawIcon = itemView.findViewById(R.id.raw_icon);
        }
    }
}
