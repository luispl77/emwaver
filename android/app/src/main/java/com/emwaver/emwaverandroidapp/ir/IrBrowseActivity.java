/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.ir;

import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;

import com.emwaver.emwaverandroidapp.R;
import com.emwaver.emwaverandroidapp.SystemBars;
import com.emwaver.emwaverandroidapp.remotes.Remote;
import com.emwaver.emwaverandroidapp.remotes.RemoteStore;
import com.google.android.material.appbar.MaterialToolbar;
import com.google.android.material.textfield.TextInputEditText;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Browse the bundled remote database and add a remote: brand, then the remotes
 * for that brand, then the keys — which you see before you save them.
 *
 * One activity walking three stages rather than three activities, because the
 * list, the search box and the back behaviour are identical at every stage and
 * the back stack is just the stage stack. That much is inherited from the IRDB
 * browser this replaces; what is gone is the network. Every stage reads
 * {@link IrLibrary}, so the whole flow works in aeroplane mode.
 */
public class IrBrowseActivity extends AppCompatActivity {

    private enum Stage { BRANDS, REMOTES, KEYS }

    /**
     * Searching brands alone would hide the 8,041 unbranded remotes, so the
     * brand stage lists both kinds of row and the type says what a tap means.
     */
    private static final class Row {
        final String title;
        final String subtitle;
        final String brand;             // BRAND rows
        final IrLibrary.Entry remote;   // REMOTE rows

        static Row brand(String name, int remotes) {
            return new Row(name, remotes + (remotes == 1 ? " remote" : " remotes"), name, null);
        }

        static Row remote(IrLibrary.Entry entry) {
            return new Row(entry.title(),
                    entry.keyCount + (entry.keyCount == 1 ? " key" : " keys"), null, entry);
        }

        static Row key(IrLibrary.Key key) {
            return new Row(key.name, key.protocol + "  " + key.code, null, null);
        }

        private Row(String title, String subtitle, String brand, IrLibrary.Entry remote) {
            this.title = title;
            this.subtitle = subtitle;
            this.brand = brand;
            this.remote = remote;
        }
    }

    /** Search caps out rather than rendering thousands of rows nobody scrolls. */
    private static final int SEARCH_LIMIT = 300;

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private RemoteStore store;
    private IrLibrary library;

    private MaterialToolbar toolbar;
    private ListView listView;
    private ProgressBar progress;
    private TextView emptyState;
    private TextInputEditText search;
    private Button addButton;

    private RowAdapter adapter;
    private final List<Row> rows = new ArrayList<>();

    private Stage stage = Stage.BRANDS;
    private String brand;
    private IrLibrary.Entry openRemote;
    private List<IrLibrary.Key> openKeys = new ArrayList<>();

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_ir_browse);
        // Same edge-to-edge rule as MainActivity. Padded at the root because
        // this screen is its own toolbar plus a list, with no bottom bar.
        SystemBars.padAllSides(findViewById(R.id.ir_browse_root));

        store = new RemoteStore(this);

        toolbar = findViewById(R.id.toolbar);
        listView = findViewById(R.id.list_view);
        progress = findViewById(R.id.progress);
        emptyState = findViewById(R.id.empty_state);
        search = findViewById(R.id.search_input);
        addButton = findViewById(R.id.add_button);

        toolbar.setNavigationOnClickListener(v -> onBackPressed());

        adapter = new RowAdapter();
        listView.setAdapter(adapter);
        listView.setOnItemClickListener((parent, view, position, id) -> select(rows.get(position)));

        addButton.setOnClickListener(v -> saveOpenRemote());

        search.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void afterTextChanged(Editable s) { refresh(); }
        });

        openLibrary();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        io.shutdownNow();
    }

    @Override
    public void onBackPressed() {
        switch (stage) {
            case KEYS:
                showRemotes(brand);
                return;
            case REMOTES:
                showBrands();
                return;
            default:
                super.onBackPressed();
        }
    }

    /** The first parse of the 1.5 MB index; every stage after this is in memory. */
    private void openLibrary() {
        setLoading(true);
        io.execute(() -> {
            try {
                IrLibrary loaded = IrLibrary.open(this);
                runOnUiThread(() -> {
                    library = loaded;
                    setLoading(false);
                    showBrands();
                });
            } catch (IOException e) {
                runOnUiThread(() -> {
                    setLoading(false);
                    toast("Could not read the bundled remotes: " + e.getMessage());
                    finish();
                });
            }
        });
    }

    // ---------------------------------------------------------------
    // Stages
    // ---------------------------------------------------------------

    private void showBrands() {
        stage = Stage.BRANDS;
        brand = null;
        openRemote = null;
        toolbar.setTitle("Add a remote");
        clearSearch();
        refresh();
    }

    private void showRemotes(String selectedBrand) {
        stage = Stage.REMOTES;
        brand = selectedBrand;
        openRemote = null;
        toolbar.setTitle(selectedBrand);
        clearSearch();
        refresh();
    }

    private void showKeys(IrLibrary.Entry entry) {
        stage = Stage.KEYS;
        openRemote = entry;
        toolbar.setTitle(entry.title());
        clearSearch();

        setLoading(true);
        io.execute(() -> {
            try {
                List<IrLibrary.Key> keys = library.keys(entry);
                runOnUiThread(() -> {
                    openKeys = keys;
                    setLoading(false);
                    refresh();
                });
            } catch (IOException e) {
                runOnUiThread(() -> {
                    setLoading(false);
                    toast("Could not read that remote: " + e.getMessage());
                    showRemotes(brand);
                });
            }
        });
    }

    private void select(Row row) {
        if (row.brand != null) {
            showRemotes(row.brand);
        } else if (row.remote != null) {
            // Reached from a label search, where the brand stage is where we
            // came from and there is no brand list to go back to.
            if (stage == Stage.BRANDS) {
                brand = row.remote.brand.isEmpty() ? null : row.remote.brand;
            }
            showKeys(row.remote);
        }
    }

    // ---------------------------------------------------------------
    // Rows
    // ---------------------------------------------------------------

    /** Rebuild the visible rows for the current stage and query. */
    private void refresh() {
        if (library == null) {
            return;
        }
        String query = search.getText() == null ? "" : search.getText().toString();
        rows.clear();

        switch (stage) {
            case BRANDS:
                if (query.trim().isEmpty()) {
                    for (String name : library.brands()) {
                        rows.add(Row.brand(name, library.remoteCount(name)));
                    }
                } else {
                    for (String name : library.searchBrands(query)) {
                        rows.add(Row.brand(name, library.remoteCount(name)));
                    }
                    for (IrLibrary.Entry entry : library.searchRemotes(query, SEARCH_LIMIT)) {
                        rows.add(Row.remote(entry));
                    }
                }
                break;
            case REMOTES:
                String needle = query.trim().toLowerCase(java.util.Locale.US);
                for (IrLibrary.Entry entry : library.remotesForBrand(brand)) {
                    if (needle.isEmpty() || entry.label.toLowerCase(java.util.Locale.US).contains(needle)) {
                        rows.add(Row.remote(entry));
                    }
                }
                break;
            case KEYS:
                for (IrLibrary.Key key : openKeys) {
                    rows.add(Row.key(key));
                }
                break;
        }

        adapter.notifyDataSetChanged();
        emptyState.setVisibility(rows.isEmpty() ? View.VISIBLE : View.GONE);
        addButton.setVisibility(stage == Stage.KEYS && !openKeys.isEmpty() ? View.VISIBLE : View.GONE);
    }

    private void clearSearch() {
        search.setText("");
    }

    private final class RowAdapter extends ArrayAdapter<Row> {
        RowAdapter() {
            super(IrBrowseActivity.this, android.R.layout.simple_list_item_2, android.R.id.text1, rows);
        }

        @NonNull
        @Override
        public View getView(int position, @Nullable View convertView, @NonNull ViewGroup parent) {
            View view = super.getView(position, convertView, parent);
            Row row = rows.get(position);
            ((TextView) view.findViewById(android.R.id.text1)).setText(row.title);
            ((TextView) view.findViewById(android.R.id.text2)).setText(row.subtitle);
            return view;
        }
    }

    // ---------------------------------------------------------------
    // Saving
    // ---------------------------------------------------------------

    private void saveOpenRemote() {
        if (openRemote == null || openKeys.isEmpty()) {
            return;
        }
        Remote remote = new Remote(uniqueName(openRemote.title()));
        for (IrLibrary.Key key : openKeys) {
            Remote.Key saved = new Remote.Key();
            saved.name = key.name;
            saved.kind = Remote.KIND_CODE;
            saved.protocol = key.protocol;
            saved.code = key.code;
            remote.keys.add(saved);
        }

        try {
            store.save(remote);
        } catch (IOException e) {
            toast("Could not save: " + e.getMessage());
            return;
        }
        toast("Added " + remote.keys.size() + " keys as \"" + remote.name + "\"");
        finish();
    }

    private String uniqueName(String base) {
        String name = base;
        int suffix = 2;
        while (store.exists(name)) {
            name = base + " " + suffix++;
        }
        return name;
    }

    // ---------------------------------------------------------------

    private void setLoading(boolean loading) {
        progress.setVisibility(loading ? View.VISIBLE : View.GONE);
        listView.setVisibility(loading ? View.GONE : View.VISIBLE);
        if (loading) {
            emptyState.setVisibility(View.GONE);
            addButton.setVisibility(View.GONE);
        }
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }
}
