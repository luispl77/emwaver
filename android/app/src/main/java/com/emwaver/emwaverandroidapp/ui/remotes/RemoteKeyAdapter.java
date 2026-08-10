/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.ui.remotes;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.emwaver.emwaverandroidapp.R;
import com.emwaver.emwaverandroidapp.remotes.KeyColor;
import com.emwaver.emwaverandroidapp.remotes.Remote;
import com.google.android.material.card.MaterialCardView;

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
     * **Every path here sets both the tint and the text colour**, including the
     * uncoloured one. Views are recycled, so the original's "only touch the
     * button when it is red or green" left a recycled POWER button still red
     * behind the next key that scrolled into its place.
     */
    private static void paint(KeyViewHolder holder, Remote.Key key) {
        Context context = holder.card.getContext();
        Integer fill = explicitFill(context, key.color);
        if (fill == null) {
            fill = fillFor(context, KeyColor.of(key.name));
        }

        int background = fill != null ? fill : ContextCompat.getColor(context, R.color.surfaceCard);
        int onBackground = fill != null
                ? readableOn(fill)
                : ContextCompat.getColor(context, R.color.textPrimary);

        holder.card.setCardBackgroundColor(background);
        holder.label.setTextColor(onBackground);

        // The marker has to be legible on whatever the card turned out to be, so
        // it is tinted with the label rather than left black on a dark red card.
        holder.rawIcon.setVisibility(key.isRaw() ? View.VISIBLE : View.GONE);
        holder.rawIcon.setImageTintList(ColorStateList.valueOf(onBackground));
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
     * Black or white, whichever the fill can carry.
     *
     * Computed rather than tabulated so that adding a colour cannot leave its
     * label unreadable — amber needs black text where the reds need white, and
     * pairing them by hand is a step someone eventually forgets.
     */
    private static int readableOn(int fill) {
        double luminance = (0.2126 * Color.red(fill)
                + 0.7152 * Color.green(fill)
                + 0.0722 * Color.blue(fill)) / 255.0;
        return luminance > 0.6 ? Color.BLACK : Color.WHITE;
    }

    static class KeyViewHolder extends RecyclerView.ViewHolder {
        final MaterialCardView card;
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
