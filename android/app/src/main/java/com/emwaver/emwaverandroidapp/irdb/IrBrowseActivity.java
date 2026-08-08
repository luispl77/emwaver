/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.irdb;

import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;

import com.emwaver.emwaverandroidapp.R;
import com.emwaver.emwaverandroidapp.remotes.Remote;
import com.emwaver.emwaverandroidapp.remotes.RemoteStore;
import com.google.android.material.appbar.MaterialToolbar;
import com.google.android.material.textfield.TextInputEditText;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Browse IRDB and import a remote: brand, then device type, then the code file,
 * whose keys become a saved remote.
 *
 * One activity walking three stages rather than three activities — the list,
 * the search box, and the back behaviour are identical at every stage, and the
 * back stack is just the stage stack.
 */
public class IrBrowseActivity extends AppCompatActivity {

    private enum Stage { BRANDS, DEVICE_TYPES, CODE_FILES }

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private IrApiClient api;
    private RemoteStore store;

    private MaterialToolbar toolbar;
    private ListView listView;
    private ProgressBar progress;
    private TextView emptyState;
    private TextInputEditText search;

    private ArrayAdapter<String> adapter;
    private final List<String> allItems = new ArrayList<>();
    private final List<String> shownItems = new ArrayList<>();

    private Stage stage = Stage.BRANDS;
    private String brand;
    private String deviceType;

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_irdb_list);
        // Same edge-to-edge rule as MainActivity. Padded at the root because
        // this screen is its own toolbar plus a list, with no bottom bar.
        com.emwaver.emwaverandroidapp.SystemBars.padAllSides(findViewById(R.id.irdb_root));

        api = new IrApiClient();
        store = new RemoteStore(this);

        toolbar = findViewById(R.id.toolbar);
        listView = findViewById(R.id.list_view);
        progress = findViewById(R.id.progress);
        emptyState = findViewById(R.id.empty_state);
        search = findViewById(R.id.search_input);

        toolbar.setNavigationOnClickListener(v -> onBackPressed());

        adapter = new ArrayAdapter<>(this, android.R.layout.simple_list_item_1, shownItems);
        listView.setAdapter(adapter);
        listView.setOnItemClickListener((parent, view, position, id) -> select(shownItems.get(position)));

        search.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void afterTextChanged(Editable s) { applyFilter(s.toString()); }
        });

        loadBrands();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        io.shutdownNow();
    }

    @Override
    public void onBackPressed() {
        switch (stage) {
            case CODE_FILES:
                loadDeviceTypes(brand);
                return;
            case DEVICE_TYPES:
                loadBrands();
                return;
            default:
                super.onBackPressed();
        }
    }

    // ---------------------------------------------------------------
    // Stages
    // ---------------------------------------------------------------

    private void loadBrands() {
        stage = Stage.BRANDS;
        toolbar.setTitle("Brands");
        fetch(() -> api.brands());
    }

    private void loadDeviceTypes(String selectedBrand) {
        stage = Stage.DEVICE_TYPES;
        brand = selectedBrand;
        toolbar.setTitle(selectedBrand);
        fetch(() -> api.deviceTypes(selectedBrand));
    }

    private void loadCodeFiles(String selectedType) {
        stage = Stage.CODE_FILES;
        deviceType = selectedType;
        toolbar.setTitle(brand + " · " + selectedType);
        fetch(() -> api.codeFiles(brand, selectedType));
    }

    private void select(String item) {
        switch (stage) {
            case BRANDS:
                loadDeviceTypes(item);
                break;
            case DEVICE_TYPES:
                loadCodeFiles(item);
                break;
            case CODE_FILES:
                importRemote(item);
                break;
        }
    }

    /**
     * IRDB names a code file "device,subdevice" (subdevice may be -1). Import
     * every key it holds as one remote.
     */
    private void importRemote(String codeFile) {
        String[] parts = codeFile.split(",");
        String device = parts.length > 0 ? parts[0].trim() : "";
        String subdevice = parts.length > 1 ? parts[1].trim() : "";

        setLoading(true);
        io.execute(() -> {
            try {
                List<IrApiClient.IrCode> codes = api.codes(brand, deviceType, device, subdevice);
                if (codes.isEmpty()) {
                    runOnUiThread(() -> {
                        setLoading(false);
                        toast("That remote has no keys");
                    });
                    return;
                }

                Remote remote = new Remote(uniqueName(brand + " " + deviceType));
                for (IrApiClient.IrCode code : codes) {
                    Remote.Key key = new Remote.Key();
                    key.name = code.functionName;
                    key.kind = Remote.KIND_IRDB;
                    key.protocol = code.protocol;
                    key.device = code.device;
                    key.subdevice = code.subdevice;
                    key.function = code.function;
                    remote.keys.add(key);
                }
                store.save(remote);

                runOnUiThread(() -> {
                    setLoading(false);
                    toast("Imported " + remote.keys.size() + " keys as \"" + remote.name + "\"");
                    finish();
                });
            } catch (IOException e) {
                runOnUiThread(() -> {
                    setLoading(false);
                    toast("Import failed: " + e.getMessage());
                });
            }
        });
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
    // List plumbing
    // ---------------------------------------------------------------

    private interface Fetcher {
        List<String> get() throws IOException;
    }

    private void fetch(Fetcher fetcher) {
        setLoading(true);
        runOnUiThread(() -> search.setText(""));
        io.execute(() -> {
            try {
                List<String> items = fetcher.get();
                runOnUiThread(() -> {
                    allItems.clear();
                    allItems.addAll(items);
                    applyFilter("");
                    setLoading(false);
                });
            } catch (IOException e) {
                runOnUiThread(() -> {
                    setLoading(false);
                    allItems.clear();
                    applyFilter("");
                    toast("Could not reach the IR service: " + e.getMessage());
                });
            }
        });
    }

    private void applyFilter(String query) {
        String needle = query.trim().toLowerCase(Locale.US);
        shownItems.clear();
        for (String item : allItems) {
            if (needle.isEmpty() || item.toLowerCase(Locale.US).contains(needle)) {
                shownItems.add(item);
            }
        }
        adapter.notifyDataSetChanged();
        emptyState.setVisibility(shownItems.isEmpty() ? View.VISIBLE : View.GONE);
    }

    private void setLoading(boolean loading) {
        progress.setVisibility(loading ? View.VISIBLE : View.GONE);
        listView.setVisibility(loading ? View.GONE : View.VISIBLE);
        if (loading) {
            emptyState.setVisibility(View.GONE);
        }
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }
}
