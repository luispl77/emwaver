/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.ui.remotes;

import android.content.Intent;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.Menu;
import android.view.MenuInflater;
import android.view.MenuItem;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.ListView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.GridLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import com.emwaver.emwaverandroidapp.DeviceConnectionManager;
import com.emwaver.emwaverandroidapp.DeviceConnectionService;
import com.emwaver.emwaverandroidapp.EmwDevice;
import com.emwaver.emwaverandroidapp.R;
import com.emwaver.emwaverandroidapp.ir.IrBrowseActivity;
import com.emwaver.emwaverandroidapp.remotes.Remote;
import com.emwaver.emwaverandroidapp.remotes.RemoteStore;
import com.emwaver.emwaverandroidapp.remotes.RemoteTransmitter;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Remotes: the list of saved remotes above a grid of keys.
 *
 * This is the old buttons screen, with the one change that matters — a key is
 * a protocol frame or a raw capture, and pressing it dispatches an opcode. There is
 * no script behind a key any more.
 */
public class RemotesFragment extends Fragment {

    private static final int GRID_COLUMNS = 3;

    private RemoteStore store;
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    private ListView remotesListView;
    private TextView remotesTitle;
    private TextView gridTitle;
    private RecyclerView grid;
    private RemoteKeyAdapter adapter;

    private final List<String> remoteNames = new ArrayList<>();
    private ArrayAdapter<String> remotesAdapter;
    private Remote current;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container,
                             @Nullable Bundle savedInstanceState) {
        setHasOptionsMenu(true);
        View root = inflater.inflate(R.layout.fragment_buttons, container, false);

        store = new RemoteStore(requireContext());

        remotesTitle = root.findViewById(R.id.remotes_list_title);
        remotesListView = root.findViewById(R.id.remotes_list_view);
        gridTitle = root.findViewById(R.id.button_grid_title);
        grid = root.findViewById(R.id.button_grid);

        remotesAdapter = new ArrayAdapter<>(requireContext(),
                android.R.layout.simple_list_item_1, remoteNames);
        remotesListView.setAdapter(remotesAdapter);
        remotesListView.setOnItemClickListener((parent, view, position, id) ->
                openRemote(remoteNames.get(position)));
        remotesListView.setOnItemLongClickListener((parent, view, position, id) -> {
            confirmDeleteRemote(remoteNames.get(position));
            return true;
        });

        adapter = new RemoteKeyAdapter(new ArrayList<>());
        adapter.setOnKeyClickListener((position, key) -> pressKey(key));
        adapter.setOnKeyLongClickListener((position, key) -> {
            showKeyDialog(position, key);
            return true;
        });
        grid.setLayoutManager(new GridLayoutManager(requireContext(), GRID_COLUMNS));
        grid.setAdapter(adapter);

        // Both cards collapse, as they always have.
        remotesTitle.setOnClickListener(v -> toggle(root.findViewById(R.id.remotes_list_card)));
        gridTitle.setOnClickListener(v -> toggle(root.findViewById(R.id.button_grid_card)));

        refreshRemotes();
        return root;
    }

    private static void toggle(View view) {
        view.setVisibility(view.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE);
    }

    @Override
    public void onResume() {
        super.onResume();
        // Coming back from the browser may have added a remote.
        refreshRemotes();
        if (current != null && store.exists(current.name)) {
            openRemote(current.name);
        }
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        io.shutdownNow();
    }

    // ---------------------------------------------------------------
    // Remotes
    // ---------------------------------------------------------------

    private void refreshRemotes() {
        remoteNames.clear();
        remoteNames.addAll(store.names());
        remotesAdapter.notifyDataSetChanged();
        remotesTitle.setText("Available Remotes (" + remoteNames.size() + ")");
    }

    private void openRemote(String name) {
        try {
            current = store.load(name);
            adapter.updateKeys(current.keys);
            gridTitle.setText("Button Grid [" + current.name + "]");
        } catch (IOException e) {
            toast("Could not open " + name + ": " + e.getMessage());
        }
    }

    private void confirmDeleteRemote(String name) {
        new AlertDialog.Builder(requireContext())
                .setTitle("Delete remote")
                .setMessage("Delete \"" + name + "\" and all of its keys?")
                .setPositiveButton("Delete", (d, w) -> {
                    store.delete(name);
                    if (current != null && current.name.equals(name)) {
                        current = null;
                        adapter.updateKeys(new ArrayList<>());
                        gridTitle.setText("Button Grid [No remote selected]");
                    }
                    refreshRemotes();
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    // ---------------------------------------------------------------
    // Keys
    // ---------------------------------------------------------------

    /**
     * Press: render, then transmit. Still off the main thread — rendering is
     * local now, but the transmit below it blocks on the device.
     */
    private void pressKey(Remote.Key key) {
        DeviceConnectionService connection =
                DeviceConnectionManager.getInstance(requireContext()).getActiveService();
        if (connection == null || !connection.checkConnection()) {
            toast("No device connected");
            return;
        }

        io.execute(() -> {
            try {
                EmwDevice device = new EmwDevice(connection);
                new RemoteTransmitter(device, connection).press(key);
                post(() -> toast("Sent " + key.name));
            } catch (IOException | EmwDevice.DeviceException e) {
                post(() -> toast("Could not send " + key.name + ": " + e.getMessage()));
            }
        });
    }

    /**
     * Long-press a key: rename it, colour it, or delete it.
     *
     * The Infrared Waver app had this and the rewrite lost it, which left the
     * grid able to *render* a red or green key with nothing able to set one.
     * Restored without the third field it used to carry — an .emw script.
     */
    private void showKeyDialog(int position, Remote.Key key) {
        if (current == null) {
            return;
        }
        View view = LayoutInflater.from(requireContext()).inflate(R.layout.dialog_edit_key, null);
        EditText nameInput = view.findViewById(R.id.keyNameInput);
        CheckBox red = view.findViewById(R.id.redColorCheckbox);
        CheckBox green = view.findViewById(R.id.greenColorCheckbox);
        TextView detail = view.findViewById(R.id.keyDetail);

        nameInput.setText(key.name);
        red.setChecked("red".equals(key.color));
        green.setChecked("green".equals(key.color));
        detail.setText(key.isRaw()
                ? "Raw capture, " + key.timingsUs.length + " pulses."
                : key.protocol + "  " + key.code);

        // One colour at a time, and neither is the default — the original
        // insisted on a colour, so a key could never be set back to plain.
        red.setOnCheckedChangeListener((v, checked) -> {
            if (checked) {
                green.setChecked(false);
            }
        });
        green.setOnCheckedChangeListener((v, checked) -> {
            if (checked) {
                red.setChecked(false);
            }
        });

        new AlertDialog.Builder(requireContext())
                .setTitle("Edit key")
                .setView(view)
                .setPositiveButton("Save", (d, w) -> {
                    String name = nameInput.getText().toString().trim();
                    if (name.isEmpty()) {
                        toast("A key needs a name");
                        return;
                    }
                    key.name = name;
                    key.color = red.isChecked() ? "red" : green.isChecked() ? "green" : "";
                    saveCurrent();
                    adapter.updateKeys(current.keys);
                })
                .setNeutralButton("Delete key", (d, w) -> {
                    if (position >= 0 && position < current.keys.size()) {
                        current.keys.remove(position);
                        saveCurrent();
                        adapter.updateKeys(current.keys);
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void saveCurrent() {
        if (current == null) {
            return;
        }
        try {
            store.save(current);
        } catch (IOException e) {
            toast("Could not save: " + e.getMessage());
        }
    }

    // ---------------------------------------------------------------
    // Menu
    // ---------------------------------------------------------------

    @Override
    public void onCreateOptionsMenu(@NonNull Menu menu, @NonNull MenuInflater inflater) {
        inflater.inflate(R.menu.buttons_menu, menu);
    }

    @Override
    public boolean onOptionsItemSelected(@NonNull MenuItem item) {
        int id = item.getItemId();
        if (id == R.id.action_add_remote_from_library) {
            startActivity(new Intent(requireContext(), IrBrowseActivity.class));
            return true;
        }
        if (id == R.id.action_new_remote) {
            promptNewRemote();
            return true;
        }
        if (id == R.id.action_learn_key) {
            promptLearnKey();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    private void promptNewRemote() {
        EditText input = new EditText(requireContext());
        input.setHint("Remote name");
        new AlertDialog.Builder(requireContext())
                .setTitle("New remote")
                .setView(input)
                .setPositiveButton("Create", (d, w) -> {
                    String name = input.getText().toString().trim();
                    if (name.isEmpty()) {
                        toast("A remote needs a name");
                        return;
                    }
                    try {
                        store.save(new Remote(name));
                        refreshRemotes();
                        openRemote(name);
                    } catch (IOException e) {
                        toast("Could not create: " + e.getMessage());
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    /**
     * Learning a key is the sampler pointed at the IR receiver. The captured
     * pulses become a raw key on the open remote.
     */
    private void promptLearnKey() {
        if (current == null) {
            toast("Open a remote first");
            return;
        }
        new AlertDialog.Builder(requireContext())
                .setTitle("Learn a key")
                .setMessage("Capture on the Sampler screen with pin A1 (IR_RX), then save the "
                          + "capture to this remote from there.")
                .setPositiveButton("OK", null)
                .show();
    }

    // ---------------------------------------------------------------

    private void post(Runnable action) {
        if (isAdded()) {
            requireActivity().runOnUiThread(action);
        }
    }

    private void toast(String message) {
        if (isAdded()) {
            Toast.makeText(requireContext(), message, Toast.LENGTH_SHORT).show();
        }
    }
}
