/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.rfid;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.BackgroundColorSpan;
import android.text.style.ForegroundColorSpan;
import android.view.LayoutInflater;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.emwaver.emwaverandroidapp.DeviceConnectionManager;
import com.emwaver.emwaverandroidapp.DeviceConnectionService;
import com.emwaver.emwaverandroidapp.EmwDevice;
import com.emwaver.emwaverandroidapp.EmwDevice.DeviceException;
import com.emwaver.emwaverandroidapp.EmwDevice.RfidException;
import com.emwaver.emwaverandroidapp.R;
import com.emwaver.emwaverandroidapp.SystemBars;
import com.emwaver.emwaverandroidapp.ui.GraticuleDrawable;
import com.google.android.material.appbar.MaterialToolbar;
import com.google.android.material.button.MaterialButton;
import com.google.android.material.button.MaterialButtonToggleGroup;
import com.google.android.material.switchmaterial.SwitchMaterial;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The RFID screen: scan a MIFARE Classic 1K, read it into a dump, keep dumps on
 * the phone, and write one back to another card. The contract is "The RFID
 * screen" in docs/rfid-gpio-waver.md and the iOS RfidView follows the same one.
 *
 * Every block transaction is self-contained on the device, so this class only
 * orchestrates: it holds no card state, and each device call runs on the single
 * worker thread with the buttons disabled until it returns.
 */
public class RfidActivity extends AppCompatActivity {

    private interface Work {
        void run(EmwDevice dev) throws DeviceException;
    }

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private DumpStore store;
    private MifareDump dump;
    private boolean busy;
    private volatile boolean cancelled;

    private TextView readerText;
    private TextView scanText;
    private TextView readText;
    private TextView dumpTitle;
    private TextView dumpText;
    private View dumpScroll;
    private TextView writeText;
    private TextView blockText;
    private TextView savedEmpty;
    private LinearLayout savedList;
    private EditText keyInput;
    private EditText blockNumber;
    private EditText blockData;
    private MaterialButtonToggleGroup keyTypeGroup;
    private SwitchMaterial includeBlock0;
    private SwitchMaterial includeTrailers;
    private MaterialButton scanButton;
    private MaterialButton readButton;
    private MaterialButton cancelButton;
    private MaterialButton saveButton;
    private MaterialButton writeButton;
    private MaterialButton blockReadButton;
    private MaterialButton blockWriteButton;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_rfid);
        getWindow().setBackgroundDrawable(new GraticuleDrawable(this));
        SystemBars.padAllSides(findViewById(R.id.rfid_root));
        store = new DumpStore(this);

        ((MaterialToolbar) findViewById(R.id.toolbar))
                .setNavigationOnClickListener(v -> finish());

        readerText = findViewById(R.id.reader_text);
        scanText = findViewById(R.id.scan_text);
        readText = findViewById(R.id.read_text);
        dumpTitle = findViewById(R.id.dump_title);
        dumpText = findViewById(R.id.dump_text);
        dumpScroll = findViewById(R.id.dump_scroll);
        writeText = findViewById(R.id.write_text);
        blockText = findViewById(R.id.block_text);
        savedEmpty = findViewById(R.id.saved_empty);
        savedList = findViewById(R.id.saved_list);
        keyInput = findViewById(R.id.key_input);
        blockNumber = findViewById(R.id.block_number);
        blockData = findViewById(R.id.block_data);
        keyTypeGroup = findViewById(R.id.key_type_group);
        includeBlock0 = findViewById(R.id.include_block0);
        includeTrailers = findViewById(R.id.include_trailers);
        scanButton = findViewById(R.id.scan_button);
        readButton = findViewById(R.id.read_button);
        cancelButton = findViewById(R.id.cancel_button);
        saveButton = findViewById(R.id.save_button);
        writeButton = findViewById(R.id.write_button);
        blockReadButton = findViewById(R.id.block_read_button);
        blockWriteButton = findViewById(R.id.block_write_button);

        scanButton.setOnClickListener(v -> submit(scanText, this::scan));
        readButton.setOnClickListener(v -> startRead());
        cancelButton.setOnClickListener(v -> cancelled = true);
        saveButton.setOnClickListener(v -> askName());
        writeButton.setOnClickListener(v -> confirmWrite());
        blockReadButton.setOnClickListener(v -> blockRead());
        blockWriteButton.setOnClickListener(v -> blockWrite());

        View blockBody = findViewById(R.id.block_body);
        View chevron = findViewById(R.id.block_chevron);
        findViewById(R.id.block_header).setOnClickListener(v -> {
            boolean open = blockBody.getVisibility() != View.VISIBLE;
            blockBody.setVisibility(open ? View.VISIBLE : View.GONE);
            chevron.setRotation(open ? 180 : 0);
        });

        includeBlock0.setOnCheckedChangeListener((b, on) -> updateEnabled());
        includeTrailers.setOnCheckedChangeListener((b, on) -> updateEnabled());

        refreshSaved();
        updateEnabled();
        if (DeviceConnectionManager.getInstance(this).isConnected()) {
            readerText.setText("Checking…");
            submit(readerText, this::initReader);
        } else {
            readerText.setText("Plug the board in");
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        cancelled = true;
        io.shutdownNow();
    }

    // ---------------------------------------------------------------
    // Running device calls
    // ---------------------------------------------------------------

    /** Runs on the worker with the buttons off. A failure lands in {@code errorOut}. */
    private void submit(TextView errorOut, Work work) {
        busy = true;
        updateEnabled();
        io.execute(() -> {
            try {
                DeviceConnectionService service =
                        DeviceConnectionManager.getInstance(this).getActiveService();
                if (service == null || !service.checkConnection()) {
                    throw new DeviceException("No device connected");
                }
                work.run(new EmwDevice(service));
            } catch (DeviceException e) {
                runOnUiThread(() -> show(errorOut, e.getMessage()));
            } finally {
                runOnUiThread(() -> {
                    busy = false;
                    updateEnabled();
                });
            }
        });
    }

    private void updateEnabled() {
        scanButton.setEnabled(!busy);
        readButton.setEnabled(!busy);
        blockReadButton.setEnabled(!busy);
        blockWriteButton.setEnabled(!busy);
        writeButton.setEnabled(!busy && dump != null && !writePlan().isEmpty());
        saveButton.setEnabled(dump != null);
    }

    private List<Integer> writePlan() {
        return RfidLogic.writePlan(dump.blocks, includeBlock0.isChecked(),
                includeTrailers.isChecked());
    }

    private static void show(TextView view, String text) {
        view.setText(text);
        view.setVisibility(View.VISIBLE);
    }

    private void ui(Runnable r) {
        runOnUiThread(r);
    }

    private int keyType() {
        return keyTypeGroup.getCheckedButtonId() == R.id.key_b_button
                ? EmwDevice.RFID_KEY_B : EmwDevice.RFID_KEY_A;
    }

    /** The key field as 6 bytes, or null (and an error on the field). */
    private byte[] key() {
        byte[] key = RfidLogic.parseHex(keyInput.getText().toString(), RfidLogic.KEY_BYTES);
        if (key == null) {
            keyInput.setError("Key must be 12 hex digits");
        }
        return key;
    }

    // ---------------------------------------------------------------
    // Reader
    // ---------------------------------------------------------------

    private void initReader(EmwDevice dev) {
        String text;
        try {
            text = String.format(Locale.US, "MFRC522 0x%02X", dev.rfidInit());
        } catch (DeviceException e) {
            text = RfidLogic.errorText(0);
        }
        String shown = text;
        ui(() -> show(readerText, shown));
    }

    private void scan(EmwDevice dev) throws DeviceException {
        byte[] card = dev.rfidSelect();
        ui(() -> showScan(card));
    }

    private void showScan(byte[] card) {
        show(scanText, "UID " + RfidLogic.hexPairs(Arrays.copyOfRange(card, 2, 6))
                + " · ATQA " + RfidLogic.hex(Arrays.copyOf(card, 2))
                + " · SAK " + RfidLogic.hex(Arrays.copyOfRange(card, 6, 7))
                + "\n" + RfidLogic.cardType(card[6] & 0xFF));
    }

    // ---------------------------------------------------------------
    // Read
    // ---------------------------------------------------------------

    private void startRead() {
        byte[] key = key();
        if (key == null) {
            return;
        }
        int keyType = keyType();
        cancelled = false;
        cancelButton.setVisibility(View.VISIBLE);
        submit(readText, dev -> {
            try {
                readCard(dev, keyType, key);
            } finally {
                ui(() -> cancelButton.setVisibility(View.GONE));
            }
        });
    }

    private void readCard(EmwDevice dev, int keyType, byte[] key) throws DeviceException {
        byte[] card = dev.rfidSelect();
        ui(() -> showScan(card));

        MifareDump d = new MifareDump();
        d.uid = RfidLogic.hex(Arrays.copyOfRange(card, 2, 6));
        d.atqa = RfidLogic.hex(Arrays.copyOf(card, 2));
        d.sak = RfidLogic.hex(Arrays.copyOfRange(card, 6, 7));
        d.name = d.uid;
        d.created = MifareDump.now();
        d.keyType = keyType == EmwDevice.RFID_KEY_A ? "A" : "B";
        d.key = RfidLogic.hex(key);

        List<Integer> locked = new ArrayList<>();
        String stopped = null;
        try {
            sectors:
            for (int sector = 0; sector < RfidLogic.SECTORS; sector++) {
                for (int block = sector * 4; block < sector * 4 + 4; block++) {
                    if (cancelled) {
                        stopped = "Read cancelled at block " + block;
                        break sectors;
                    }
                    int shown = block;
                    ui(() -> show(readText, "Reading block " + shown + " of " + RfidLogic.BLOCKS));
                    try {
                        byte[] data = dev.rfidRead(block, keyType, key);
                        if (RfidLogic.isTrailer(block) && keyType == EmwDevice.RFID_KEY_A) {
                            RfidLogic.fillTrailerKey(data, key);
                        }
                        d.blocks[block] = RfidLogic.hex(data);
                    } catch (RfidException e) {
                        if (e.code == 1) {
                            stopped = "The card left the field at block " + block;
                            break sectors;
                        }
                        if (e.code == 5 && block % 4 == 0) {
                            locked.add(sector);
                            break;
                        }
                    }
                }
            }
        } catch (DeviceException e) {
            stopped = e.getMessage();
        }

        String summary = RfidLogic.readSummary(d.blocks, locked);
        String text = stopped == null ? summary : summary + "\n" + stopped;
        boolean any = RfidLogic.blocksRead(d.blocks) > 0;
        ui(() -> {
            if (any) {
                setDump(d);
            }
            show(readText, text);
        });
    }

    // ---------------------------------------------------------------
    // Dump
    // ---------------------------------------------------------------

    private void setDump(MifareDump d) {
        dump = d;
        dumpTitle.setText(d.name + " · UID " + d.uid + " · "
                + RfidLogic.blocksRead(d.blocks) + " of " + RfidLogic.BLOCKS + " blocks");
        dumpText.setText(render(d));
        dumpScroll.setVisibility(View.VISIBLE);
        updateEnabled();
    }

    private CharSequence render(MifareDump d) {
        int fade = ContextCompat.getColor(this, R.color.emw_ink_fade);
        int tint = ContextCompat.getColor(this, R.color.emw_copper_tint);
        SpannableStringBuilder sb = new SpannableStringBuilder();
        for (int sector = 0; sector < RfidLogic.SECTORS; sector++) {
            if (sector > 0) {
                sb.append('\n');
            }
            append(sb, "Sector " + sector + (sector == 0 ? " · block 0 manufacturer" : ""),
                    new ForegroundColorSpan(fade));
            for (int block = sector * 4; block < sector * 4 + 4; block++) {
                String hex = d.blocks[block];
                String line = String.format(Locale.US, "%02d  ", block)
                        + (hex == null ? "-- unread --" : hex.replaceAll("(..)(?=.)", "$1 "));
                sb.append('\n');
                if (hex == null) {
                    append(sb, line, new ForegroundColorSpan(fade));
                } else if (RfidLogic.isTrailer(block)) {
                    append(sb, line, new BackgroundColorSpan(tint));
                } else {
                    sb.append(line);
                }
            }
        }
        return sb;
    }

    private static void append(SpannableStringBuilder sb, String text, Object span) {
        int start = sb.length();
        sb.append(text);
        sb.setSpan(span, start, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
    }

    // ---------------------------------------------------------------
    // Saved dumps
    // ---------------------------------------------------------------

    private void askName() {
        View view = LayoutInflater.from(this).inflate(R.layout.dialog_rfid_name, null);
        EditText input = view.findViewById(R.id.rfid_name_input);
        input.setText(dump.name);
        input.selectAll();
        new AlertDialog.Builder(this)
                .setTitle("Save dump")
                .setView(view)
                .setPositiveButton("Save", (d, w) -> {
                    String name = input.getText().toString().trim();
                    dump.name = name.isEmpty() ? dump.uid : name;
                    try {
                        store.save(dump);
                    } catch (IOException e) {
                        toast("Could not save: " + e.getMessage());
                        return;
                    }
                    setDump(dump);
                    refreshSaved();
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void refreshSaved() {
        savedList.removeAllViews();
        List<MifareDump> dumps = store.list();
        savedEmpty.setVisibility(dumps.isEmpty() ? View.VISIBLE : View.GONE);
        for (MifareDump d : dumps) {
            View row = LayoutInflater.from(this).inflate(R.layout.item_rfid_dump, savedList, false);
            ((TextView) row.findViewById(R.id.dump_name)).setText(d.name);
            ((TextView) row.findViewById(R.id.dump_meta)).setText(d.uid + " · "
                    + d.created.substring(0, 10) + " · "
                    + RfidLogic.blocksRead(d.blocks) + " of " + RfidLogic.BLOCKS + " blocks");
            row.findViewById(R.id.dump_open).setOnClickListener(v -> setDump(d));
            row.findViewById(R.id.dump_share).setOnClickListener(v -> share(d));
            row.findViewById(R.id.dump_delete).setOnClickListener(v -> new AlertDialog.Builder(this)
                    .setTitle("Delete dump")
                    .setMessage("Delete \"" + d.name + "\"?")
                    .setPositiveButton("Delete", (dialog, w) -> {
                        store.delete(d.id);
                        refreshSaved();
                    })
                    .setNegativeButton("Cancel", null)
                    .show());
            savedList.addView(row);
        }
    }

    private void share(MifareDump d) {
        Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider",
                store.file(d.id));
        Intent send = new Intent(Intent.ACTION_SEND)
                .setType("application/json")
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivity(Intent.createChooser(send, "Share dump"));
    }

    // ---------------------------------------------------------------
    // Write
    // ---------------------------------------------------------------

    private void confirmWrite() {
        byte[] key = key();
        if (key == null) {
            return;
        }
        boolean trailers = includeTrailers.isChecked();
        List<Integer> plan = writePlan();
        int keyType = keyType();
        MifareDump d = dump;
        Runnable go = () -> submit(writeText, dev -> writeCard(dev, d, plan, keyType, key));
        confirm("Write", "Write " + plan.size() + " blocks to the card in the field? "
                + "This overwrites them.", "Write", () -> {
            if (trailers) {
                confirm("Write", "A wrong trailer locks its sector for good. "
                        + "Write the trailers too?", "Write trailers", go);
            } else {
                go.run();
            }
        });
    }

    private void writeCard(EmwDevice dev, MifareDump d, List<Integer> plan, int keyType,
                           byte[] key) {
        int written = 0;
        List<Integer> failed = new ArrayList<>();
        List<String> reasons = new ArrayList<>();
        String stop = null;
        for (int block : plan) {
            int shown = block;
            ui(() -> show(writeText, "Writing block " + shown));
            try {
                dev.rfidWrite(block, keyType, key,
                        RfidLogic.parseHex(d.blocks[block], RfidLogic.BLOCK_BYTES));
                written++;
            } catch (RfidException e) {
                if (e.code == 1) {
                    stop = "the card left the field at block " + block;
                    break;
                }
                failed.add(block);
                reasons.add(e.getMessage());
            } catch (DeviceException e) {
                stop = e.getMessage();
                break;
            }
        }
        String text = RfidLogic.writeResult(written, failed, reasons, stop);
        ui(() -> show(writeText, text));
    }

    // ---------------------------------------------------------------
    // Single block
    // ---------------------------------------------------------------

    /** The block number field, or -1 (and a message) when it is not 0-63. */
    private int blockIndex() {
        try {
            int block = Integer.parseInt(blockNumber.getText().toString());
            if (block >= 0 && block < RfidLogic.BLOCKS) {
                return block;
            }
        } catch (NumberFormatException ignored) {
        }
        show(blockText, "Block must be 0 to 63");
        return -1;
    }

    private void blockRead() {
        int block = blockIndex();
        byte[] key = key();
        if (block < 0 || key == null) {
            return;
        }
        int keyType = keyType();
        blockText.setVisibility(View.GONE);
        submit(blockText, dev -> {
            byte[] data = dev.rfidRead(block, keyType, key);
            ui(() -> blockData.setText(RfidLogic.hex(data)));
        });
    }

    private void blockWrite() {
        int block = blockIndex();
        byte[] key = key();
        if (block < 0 || key == null) {
            return;
        }
        byte[] data = RfidLogic.parseHex(blockData.getText().toString(), RfidLogic.BLOCK_BYTES);
        if (data == null) {
            show(blockText, "Data must be 32 hex digits");
            return;
        }
        int keyType = keyType();
        Runnable go = () -> {
            blockText.setVisibility(View.GONE);
            submit(blockText, dev -> {
                dev.rfidWrite(block, keyType, key, data);
                ui(() -> show(blockText, "Block " + block + " written"));
            });
        };
        if (block == 0) {
            confirm("Write block 0?", "Block 0 is the manufacturer block. Only magic cards "
                    + "accept it.", "Write", go);
        } else if (RfidLogic.isTrailer(block)) {
            confirm("Write block " + block + "?",
                    "A wrong trailer locks its sector for good.", "Write", go);
        } else {
            go.run();
        }
    }

    // ---------------------------------------------------------------

    private void confirm(String title, String message, String action, Runnable onYes) {
        new AlertDialog.Builder(this)
                .setTitle(title)
                .setMessage(message)
                .setPositiveButton(action, (d, w) -> onYes.run())
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }
}
