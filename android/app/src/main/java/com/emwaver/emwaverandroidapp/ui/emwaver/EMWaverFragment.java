/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.ui.emwaver;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.Fragment;

import com.emwaver.emwaverandroidapp.BuildConfig;
import com.emwaver.emwaverandroidapp.DeviceConnectionManager;
import com.emwaver.emwaverandroidapp.DeviceConnectionService;
import com.emwaver.emwaverandroidapp.EmwDevice;
import com.emwaver.emwaverandroidapp.EmwTerminal;
import com.emwaver.emwaverandroidapp.R;
import com.emwaver.emwaverandroidapp.USBService;
import com.emwaver.emwaverandroidapp.rfid.RfidActivity;

import java.util.Locale;

/**
 * Home: connection state, board and firmware version, a link out to the web
 * flasher, and the terminal.
 *
 * The terminal lives here rather than on its own screen. It is app-side: the
 * firmware has no command parser, so {@link EmwTerminal} translates a small
 * fixed vocabulary into opcodes and pretty-prints what comes back.
 */
public class EMWaverFragment extends Fragment {
    private static final int EMW_OP_VERSION = 0x01;

    /** The recovery flasher. Chrome on Android can drive DFU over WebUSB. */
    private static final String FLASHER_URL = "https://emwaver.ai/flash";

    private TextView connectionStateText;
    private TextView connectionDetailText;
    private TextView deviceVersionText;
    private TextView deviceVersionStatusText;
    private TextView updateLabel;
    private Button updateButton;
    private View rfidCard;

    private TextView boardText;
    private EditText terminalInput;
    private TextView terminalOutput;
    private ScrollView terminalScroll;
    private String deviceBoard = null;
    private long lastBoardRequestMs = 0;

    private DeviceConnectionManager connectionManager;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private Runnable tickRunnable;

    private boolean lastConnected = false;
    private String deviceEmwaverVersion = null;
    private final String appEmwaverVersion = BuildConfig.VERSION_NAME;

    private long lastAutoConnectAttemptMs = 0;
    private long lastVersionRequestMs = 0;

    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, ViewGroup container, Bundle savedInstanceState) {
        View root = inflater.inflate(R.layout.fragment_emwaver, container, false);

        connectionStateText = root.findViewById(R.id.connection_state_text);
        connectionDetailText = root.findViewById(R.id.connection_detail_text);
        deviceVersionText = root.findViewById(R.id.device_version_text);
        deviceVersionStatusText = root.findViewById(R.id.device_version_status_text);
        updateLabel = root.findViewById(R.id.update_label);
        updateButton = root.findViewById(R.id.update_device_button);

        if (updateButton != null) {
            updateButton.setOnClickListener(v -> openFlasher());
        }

        rfidCard = root.findViewById(R.id.rfid_card);
        root.findViewById(R.id.rfid_open_button).setOnClickListener(
                v -> startActivity(new Intent(requireContext(), RfidActivity.class)));

        boardText = root.findViewById(R.id.device_board_text);
        terminalInput = root.findViewById(R.id.terminal_input);
        terminalOutput = root.findViewById(R.id.terminal_output);
        terminalScroll = root.findViewById(R.id.terminal_scroll);

        if (terminalInput != null) {
            terminalInput.setOnEditorActionListener((v, actionId, event) -> {
                runTerminalLine(terminalInput.getText().toString());
                terminalInput.setText("");
                return true;
            });
        }
        Button terminalSend = root.findViewById(R.id.terminal_send);
        if (terminalSend != null) {
            terminalSend.setOnClickListener(v -> {
                runTerminalLine(terminalInput.getText().toString());
                terminalInput.setText("");
            });
        }
        appendTerminal("EMWaver terminal. Type 'help' for the command list.");

        return root;
    }

    @Override
    public void onStart() {
        super.onStart();
        connectionManager = DeviceConnectionManager.getInstance(requireContext());
        startTicking();
    }

    @Override
    public void onStop() {
        super.onStop();
        stopTicking();
    }

    private void startTicking() {
        stopTicking();
        tickRunnable = new Runnable() {
            @Override
            public void run() {
                updateUiOnce();
                handler.postDelayed(this, 900);
            }
        };
        handler.post(tickRunnable);
    }

    private void stopTicking() {
        if (tickRunnable != null) {
            handler.removeCallbacks(tickRunnable);
            tickRunnable = null;
        }
    }

    /**
     * Flashing happens on the web, not in the app. The STM32F042 has no room
     * for a bootloader, so every update goes through the ROM's DFU mode, and
     * one WebUSB implementation serves desktop Chrome and Android Chrome alike
     * rather than three native ones. iOS cannot do this step at all.
     */
    private void openFlasher() {
        if (connectionManager != null && connectionManager.isConnected()) {
            connectionManager.disconnect();
        }
        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(FLASHER_URL)));
    }

    // ---------------------------------------------------------------
    // Terminal
    // ---------------------------------------------------------------

    private void runTerminalLine(String line) {
        if (line == null || line.trim().isEmpty()) {
            return;
        }
        appendTerminal("> " + line.trim());

        DeviceConnectionService service =
                connectionManager != null ? connectionManager.getActiveService() : null;
        if (service == null || !service.checkConnection()) {
            appendTerminal("no device connected");
            return;
        }

        new Thread(() -> {
            String result = new EmwTerminal(new EmwDevice(service)).run(line);
            handler.post(() -> appendTerminal(result));
        }, "EMW-Terminal").start();
    }

    private void appendTerminal(String text) {
        if (!isAdded() || terminalOutput == null || text == null || text.isEmpty()) {
            return;
        }
        terminalOutput.append(text + "\n");
        if (terminalScroll != null) {
            terminalScroll.post(() -> terminalScroll.fullScroll(View.FOCUS_DOWN));
        }
    }

    private void updateUiOnce() {
        if (!isAdded()) {
            return;
        }
        if (connectionManager == null) {
            connectionManager = DeviceConnectionManager.getInstance(requireContext());
        }

        boolean connected = connectionManager != null && connectionManager.isConnected();
        USBService usbService = connectionManager != null ? connectionManager.getUsbService() : null;
        boolean dfuConnected = usbService != null && usbService.isFlashDeviceConnected();

        // Auto-connect (desktop parity): when not connected and not explicitly in Update Mode.
        long now = System.currentTimeMillis();
        if (!connected && !dfuConnected && connectionManager != null) {
            if (now - lastAutoConnectAttemptMs > 1200) {
                lastAutoConnectAttemptMs = now;
                connectionManager.checkForUsbDevices();
            }
        }

        if (connected != lastConnected) {
            lastConnected = connected;
            if (!connected) {
                deviceEmwaverVersion = null;
                deviceBoard = null;
            }
        }

        // Connection UI
        if (connectionStateText != null) {
            if (connected) {
                setChip(connectionStateText, "Linked", R.color.emw_sky, R.drawable.emw_bg_chip);
            } else if (dfuConnected) {
                setChip(connectionStateText, "Update mode", R.color.emw_copper,
                        R.drawable.emw_bg_chip_copper);
            } else {
                setChip(connectionStateText, "Searching", R.color.emw_ink_fade,
                        R.drawable.emw_bg_chip_muted);
            }
        }
        if (connectionDetailText != null) {
            if (connected) {
                connectionDetailText.setText("USB-MIDI · class compliant");
            } else if (dfuConnected) {
                connectionDetailText.setText("plugged in, in Update Mode");
            } else {
                connectionDetailText.setText("plug the board in, or enter Update Mode");
            }
        }

        // Version query (opcode 0x01)
        if (connected && (deviceEmwaverVersion == null) && (now - lastVersionRequestMs > 1200)) {
            lastVersionRequestMs = now;
            queryDeviceVersionAsync();
        }

        // Board type (opcode 0x09). Both boards run one firmware; the slug comes
        // from whether a CC1101 answered at boot.
        if (connected && (deviceBoard == null) && (now - lastBoardRequestMs > 1200)) {
            lastBoardRequestMs = now;
            queryBoardAsync();
        }
        // The board name is now the headline of the screen, so it always says
        // something. It used to be blanked when disconnected, which left the
        // largest element on Home empty and the card looking broken rather than
        // idle.
        if (boardText != null) {
            if (connected && deviceBoard != null) {
                boardText.setText(boardLabel(deviceBoard));
            } else if (dfuConnected) {
                boardText.setText("Update mode");
            } else if (connected) {
                boardText.setText("Identifying…");
            } else {
                boardText.setText("No device");
            }
        }

        rfidCard.setVisibility(
                connected && EmwDevice.BOARD_RFID.equals(deviceBoard) ? View.VISIBLE : View.GONE);

        if (deviceVersionText != null) {
            deviceVersionText.setText(
                    connected && deviceEmwaverVersion != null ? "v" + deviceEmwaverVersion : "—");
        }

        boolean mismatch = connected
            && deviceEmwaverVersion != null
            && appEmwaverVersion != null
            && !deviceEmwaverVersion.equals(appEmwaverVersion);

        Integer cmp = (mismatch ? compareSemver(deviceEmwaverVersion, appEmwaverVersion) : null);
        boolean deviceOlder = mismatch && (cmp == null || cmp < 0);

        if (deviceVersionStatusText != null) {
            if (dfuConnected) {
                deviceVersionStatusText.setText("Device connected in Update Mode.");
            } else if (!connected) {
                deviceVersionStatusText.setText("Connect a device to check");
            } else if (deviceEmwaverVersion == null) {
                deviceVersionStatusText.setText("Checking device...");
            } else if (mismatch) {
                deviceVersionStatusText.setText(
                    "Your device is running an "
                        + (deviceOlder ? "older" : "different")
                        + " EMWaver version "
                        + deviceEmwaverVersion
                        + ". Update it."
                );
            } else {
                deviceVersionStatusText.setText("Device emwaver version is up to date");
            }
        }

        boolean showUpdate = dfuConnected || mismatch;
        if (updateLabel != null) {
            updateLabel.setVisibility(showUpdate ? View.VISIBLE : View.GONE);
        }
        if (updateButton != null) {
            updateButton.setVisibility(showUpdate ? View.VISIBLE : View.GONE);
        }
    }

    /**
     * Set a state chip's text, ink and background together.
     *
     * <p>The three states need three different fills, and a {@code
     * backgroundTint} cannot express them: tinting a shape replaces its solid
     * AND its stroke with one flat colour, losing the tint-plus-hairline that
     * every surface in this design is built from. So the drawable is swapped —
     * and the padding is captured and restored around it, because {@code
     * setBackgroundResource} overwrites a view's padding with the new
     * drawable's, which for a plain shape is zero. Without that the chip
     * collapses onto its own text the first time the device connects.
     */
    private void setChip(TextView chip, String text, int textColorRes, int backgroundRes) {
        final int left = chip.getPaddingLeft();
        final int top = chip.getPaddingTop();
        final int right = chip.getPaddingRight();
        final int bottom = chip.getPaddingBottom();

        chip.setText(text);
        chip.setTextColor(ContextCompat.getColor(requireContext(), textColorRes));
        chip.setBackgroundResource(backgroundRes);
        chip.setPadding(left, top, right, bottom);
    }

    private void queryDeviceVersionAsync() {
        new Thread(() -> {
            try {
                if (connectionManager == null || !connectionManager.isConnected()) {
                    return;
                }
                DeviceConnectionService service = connectionManager.getActiveService();
                if (service == null || !service.checkConnection()) {
                    return;
                }

                byte[] resp = service.sendCommand(new byte[]{(byte) EMW_OP_VERSION}, 1500);
                String parsed = parseVersionResponse(resp);
                if (parsed == null) {
                    return;
                }

                handler.post(() -> {
                    if (!isAdded()) return;
                    deviceEmwaverVersion = parsed;
                    updateUiOnce();
                });
            } catch (Exception ignored) {
            }
        }, "EMW-Version").start();
    }

    private void queryBoardAsync() {
        new Thread(() -> {
            DeviceConnectionService service =
                    connectionManager != null ? connectionManager.getActiveService() : null;
            if (service == null || !service.checkConnection()) {
                return;
            }
            try {
                String board = new EmwDevice(service).board();
                handler.post(() -> {
                    if (!isAdded()) return;
                    deviceBoard = board;
                    updateUiOnce();
                });
            } catch (EmwDevice.DeviceException ignored) {
            }
        }, "EMW-Board").start();
    }

    private static String boardLabel(String slug) {
        if (EmwDevice.BOARD_EMWAVER.equals(slug)) {
            return "EMWaver — 433 MHz + IR";
        }
        if (EmwDevice.BOARD_ISM.equals(slug)) {
            return "ISM Waver — 433 MHz";
        }
        if (EmwDevice.BOARD_INFRARED.equals(slug)) {
            return "Infrared Waver";
        }
        if (EmwDevice.BOARD_RFID.equals(slug)) {
            return "RFID Waver — 13.56 MHz";
        }
        return slug;
    }

    private static String parseVersionResponse(byte[] response) {
        if (response == null || response.length < 4) {
            return null;
        }

        int status = response[0] & 0xFF;
        if (status != 0x80) {
            return null;
        }
        int major = response[1] & 0xFF;
        int minor = response[2] & 0xFF;
        int patch = response[3] & 0xFF;
        return String.format(Locale.US, "%d.%d.%d", major, minor, patch);
    }

    private static int[] parseSemver(String input) {
        if (input == null) return null;
        String trimmed = input.trim();
        String[] parts = trimmed.split("\\.");
        if (parts.length != 3) return null;
        try {
            int a = Integer.parseInt(parts[0]);
            int b = Integer.parseInt(parts[1]);
            int c = Integer.parseInt(parts[2]);
            if (a < 0 || b < 0 || c < 0) return null;
            return new int[]{a, b, c};
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static Integer compareSemver(String a, String b) {
        int[] pa = parseSemver(a);
        int[] pb = parseSemver(b);
        if (pa == null || pb == null) return null;
        for (int i = 0; i < 3; i++) {
            if (pa[i] < pb[i]) return -1;
            if (pa[i] > pb[i]) return 1;
        }
        return 0;
    }
}
