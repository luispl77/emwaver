/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.ui.remotes;

import android.graphics.Color;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import com.emwaver.emwaverandroidapp.R;
import com.emwaver.emwaverandroidapp.remotes.Remote;

import java.util.ArrayList;
import java.util.List;

/**
 * The key grid. Unchanged from the original buttons screen except for what a
 * tap carries: a key, not a script to execute.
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
        holder.button.setText(key.name);

        if ("red".equals(key.color)) {
            holder.button.setBackgroundColor(Color.RED);
        } else if ("green".equals(key.color)) {
            holder.button.setBackgroundColor(Color.GREEN);
        }

        holder.button.setOnClickListener(v -> {
            if (clickListener != null) {
                clickListener.onKeyClick(holder.getAdapterPosition(), key);
            }
        });

        holder.button.setOnLongClickListener(v -> longClickListener != null
                && longClickListener.onKeyLongClick(holder.getAdapterPosition(), key));
    }

    @Override
    public int getItemCount() {
        return keys.size();
    }

    static class KeyViewHolder extends RecyclerView.ViewHolder {
        final Button button;

        KeyViewHolder(View itemView) {
            super(itemView);
            this.button = itemView.findViewById(R.id.remote_button);
        }
    }
}
