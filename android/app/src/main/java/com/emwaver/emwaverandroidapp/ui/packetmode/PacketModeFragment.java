/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package com.emwaver.emwaverandroidapp.ui.packetmode;

import android.os.Bundle;
import android.text.InputFilter;
import android.util.Log;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.fragment.app.Fragment;
import androidx.lifecycle.ViewModelProvider;

import com.emwaver.emwaverandroidapp.DeviceConnectionManager;
import com.emwaver.emwaverandroidapp.DeviceConnectionService;
import com.emwaver.emwaverandroidapp.EmwDevice;
import com.emwaver.emwaverandroidapp.R;
import com.emwaver.emwaverandroidapp.databinding.FragmentPacketModeBinding;

import java.util.Arrays;
import java.util.Locale;

public class PacketModeFragment extends Fragment {

    private FragmentPacketModeBinding binding;

    private PacketModeViewModel packetModeViewModel;

    private DeviceConnectionManager connectionManager;

    private static final String TAG = "PacketMode";

    private static final double CC1101_F_XTAL_HZ = 26_000_000.0;
    private static final double DEFAULT_FREQ_MHZ = 433.920;

    // NOTE: If your Tesla encoding really is ~400 µs per bit, that’s ~2500 bps.
    // If you want the legacy 100 kbps scripts instead, change this or use the UI to set it.
    private static final int DEFAULT_DATARATE_BPS = 2_500;
    private static final int DEFAULT_TX_POWER_DBM = 10;
    private static final byte[] DEFAULT_TESLA_SYNC_WORD = {(byte) 0xCB, (byte) 0x8A};
    private static final byte[] DEFAULT_TESLA_PAYLOAD = {
            (byte) 0x32, (byte) 0xCC, (byte) 0xCC, (byte) 0xCB, (byte) 0x4D, (byte) 0x2D, (byte) 0x4A,
            (byte) 0xD3, (byte) 0x4C, (byte) 0xAB, (byte) 0x4B, (byte) 0x15, (byte) 0x96, (byte) 0x65,
            (byte) 0x99, (byte) 0x99, (byte) 0x96, (byte) 0x9A, (byte) 0x5A, (byte) 0x95, (byte) 0xA6,
            (byte) 0x99, (byte) 0x56, (byte) 0x96, (byte) 0x2B, (byte) 0x2C, (byte) 0xCB, (byte) 0x33,
            (byte) 0x33, (byte) 0x2D, (byte) 0x34, (byte) 0xB5, (byte) 0x2B, (byte) 0x4D, (byte) 0x32,
            (byte) 0xAD, (byte) 0x28
    };

    // CC1101 registers
    private static final byte CC1101_IOCFG2 = 0x00;
    private static final byte CC1101_IOCFG1 = 0x01;
    private static final byte CC1101_IOCFG0 = 0x02;
    private static final byte CC1101_FIFOTHR = 0x03;
    private static final byte CC1101_SYNC1 = 0x04;
    private static final byte CC1101_SYNC0 = 0x05;
    private static final byte CC1101_PKTLEN = 0x06;
    private static final byte CC1101_PKTCTRL1 = 0x07;
    private static final byte CC1101_PKTCTRL0 = 0x08;
    private static final byte CC1101_ADDR = 0x09;
    private static final byte CC1101_CHANNR = 0x0A;
    private static final byte CC1101_FSCTRL1 = 0x0B;
    private static final byte CC1101_FSCTRL0 = 0x0C;
    private static final byte CC1101_FREQ2 = 0x0D;
    private static final byte CC1101_FREQ1 = 0x0E;
    private static final byte CC1101_FREQ0 = 0x0F;
    private static final byte CC1101_MDMCFG4 = 0x10;
    private static final byte CC1101_MDMCFG3 = 0x11;
    private static final byte CC1101_MDMCFG2 = 0x12;
    private static final byte CC1101_MDMCFG1 = 0x13;
    private static final byte CC1101_MDMCFG0 = 0x14;
    private static final byte CC1101_DEVIATN = 0x15;

    private static final byte CC1101_MCSM2 = 0x16;
    private static final byte CC1101_MCSM1 = 0x17;
    private static final byte CC1101_MCSM0 = 0x18;
    private static final byte CC1101_FOCCFG = 0x19;
    private static final byte CC1101_BSCFG = 0x1A;
    private static final byte CC1101_AGCCTRL2 = 0x1B;
    private static final byte CC1101_AGCCTRL1 = 0x1C;
    private static final byte CC1101_AGCCTRL0 = 0x1D;
    private static final byte CC1101_WOREVT1 = 0x1E;
    private static final byte CC1101_WOREVT0 = 0x1F;
    private static final byte CC1101_WORCTRL = 0x20;
    private static final byte CC1101_FREND1 = 0x21;
    private static final byte CC1101_FREND0 = 0x22;
    private static final byte CC1101_FSCAL3 = 0x23;
    private static final byte CC1101_FSCAL2 = 0x24;
    private static final byte CC1101_FSCAL1 = 0x25;
    private static final byte CC1101_FSCAL0 = 0x26;
    private static final byte CC1101_RCCTRL1 = 0x27;
    private static final byte CC1101_RCCTRL0 = 0x28;
    private static final byte CC1101_FSTEST = 0x29;
    private static final byte CC1101_PTEST = 0x2A;
    private static final byte CC1101_AGCTEST = 0x2B;
    private static final byte CC1101_TEST2 = 0x2C;
    private static final byte CC1101_TEST1 = 0x2D;
    private static final byte CC1101_TEST0 = 0x2E;

    // Status registers / FIFOs
    private static final byte CC1101_TXBYTES = 0x3A;
    private static final byte CC1101_RXBYTES = 0x3B;
    private static final byte CC1101_PATABLE = 0x3E;
    private static final byte CC1101_TXFIFO = 0x3F;
    private static final byte CC1101_RXFIFO = 0x3F;

    // Strobes
    private static final byte CC1101_SRES = 0x30;
    private static final byte CC1101_SCAL = 0x33;
    private static final byte CC1101_SRX = 0x34;
    private static final byte CC1101_STX = 0x35;
    private static final byte CC1101_SIDLE = 0x36;
    private static final byte CC1101_SFRX = 0x3A;
    private static final byte CC1101_SFTX = 0x3B;

    // Modulations (MDMCFG2 bits 6:4)
    private static final byte MOD_2FSK = 0;
    private static final byte MOD_ASK = 3;

    private static final byte BYTES_IN_RXFIFO = 0x7F;
    private static final byte PKTCTRL0_PACKET_MODE = 0x00;

    public View onCreateView(@NonNull LayoutInflater inflater,
                             ViewGroup container, Bundle savedInstanceState) {

        packetModeViewModel = new ViewModelProvider(this).get(PacketModeViewModel.class);

        binding = FragmentPacketModeBinding.inflate(inflater, container, false);
        View root = binding.getRoot();

        connectionManager = DeviceConnectionManager.getInstance(requireContext());

        InputFilter hexFilter = (source, start, end, dest, dstart, dend) -> {
            for (int i = start; i < end; i++) {
                if (!Character.toString(source.charAt(i)).matches("[0-9a-fA-F]*")) {
                    return "";
                }
            }
            return null;
        };


        binding.sendTesla.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (connectionManager == null || !connectionManager.isConnected()) {
                    showToastOnUiThread("Not connected");
                    return;
                }
                new Thread(() -> {
                    boolean ok = sendTeslaFromUi();
                    showToastOnUiThread(ok ? "sent" : "send failed");
                }).start();
            }
        });

        binding.manchesterSwitch.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (connectionManager == null || !connectionManager.isConnected()) {
                    showToastOnUiThread("Not connected");
                    binding.manchesterSwitch.setChecked(!binding.manchesterSwitch.isChecked());
                    return;
                }
                boolean isChecked = binding.manchesterSwitch.isChecked();
                // isChecked will be true if the switch is currently to the right (Manchester)
                new Thread(() -> {
                    if(setManchesterEncoding(isChecked)) {
                        showToastOnUiThread("Manchester encoding set successfully to " + isChecked);
                    } else {
                        showToastOnUiThread("Failed to set encoding");
                        // Revert the switch to its previous state on failure
                        // Must run on UI thread as it modifies the view
                        getActivity().runOnUiThread(() -> binding.manchesterSwitch.setChecked(!isChecked));
                    }
                }).start();
            }
        });


        binding.datarateTextInput.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_DONE) {
                if (connectionManager == null || !connectionManager.isConnected()) {
                    showToastOnUiThread("Not connected");
                    return false;
                }
                new Thread(() -> {
                    String dataRateStr = binding.datarateTextInput.getText().toString();
                    // Parse the string to an integer
                    try {
                        int dataRate = Integer.parseInt(dataRateStr);

                        // Now use dataRate to set the data rate
                        if (setDataRate(dataRate)) {
                            showToastOnUiThread("Data rate set to " + dataRate + " successfully");
                        } else {
                            showToastOnUiThread("Error setting data rate");
                        }
                    } catch (NumberFormatException e) {
                        showToastOnUiThread("Invalid data rate entered");
                    }
                }).start();
            }
            return false;
        });

        binding.deviationTextInput.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_DONE) {
                if (connectionManager == null || !connectionManager.isConnected()) {
                    showToastOnUiThread("Not connected");
                    return false;
                }
                new Thread(() -> {
                    String deviationStr = binding.deviationTextInput.getText().toString().trim();
                    // Parse the string to an integer
                    try {
                        int deviation = Integer.parseInt(deviationStr);

                        // Now use deviation to set the deviation
                        if (setDeviation(deviation)) {
                            showToastOnUiThread("Deviation set to " + deviation + " successfully");
                        } else {
                            showToastOnUiThread("Error setting deviation");
                        }
                    } catch (NumberFormatException e) {
                        showToastOnUiThread("Invalid deviation entered");
                    }
                }).start();
                return true; // Consume the action
            }
            return false; // Pass the event on to other listeners
        });


        binding.syncwordTextInput.setFilters(new InputFilter[]{hexFilter});
        binding.syncwordTextInput.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_DONE) {
                if (connectionManager == null || !connectionManager.isConnected()) {
                    showToastOnUiThread("Not connected");
                    return false;
                }
                new Thread(() -> {
                    String hexInput = binding.syncwordTextInput.getText().toString().trim();
                    // Check if the input is a 4-character hex string
                    if (hexInput.length() != 4) {
                        showToastOnUiThread("Input must be a 4-character hex value");
                        return;
                    }
                    // Convert hex string to byte array
                    byte[] syncWord = convertHexStringToByteArray(hexInput);
                    if (syncWord == null) {
                        showToastOnUiThread("Invalid hex input");
                        return;
                    }
                    // Set the sync word
                    if (setSyncWord(syncWord)) {
                        showToastOnUiThread("Sync word set successfully to " + hexInput);
                    } else {
                        showToastOnUiThread("Error setting Sync word");
                    }
                }).start();
            }
            return false;
        });




        binding.initTransmitButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (connectionManager == null || !connectionManager.isConnected()) {
                    showToastOnUiThread("Not connected");
                    return;
                }
                new Thread(() -> {
                    sendInit();
                    showToastOnUiThread("check terminal");
                }).start();
            }
        });

        binding.initReceiveButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (connectionManager == null || !connectionManager.isConnected()) {
                    showToastOnUiThread("Not connected");
                    return;
                }
                new Thread(() -> {
                    sendInitRx();
                    showToastOnUiThread("check terminal");
                }).start();
            }
        });

        binding.receivePayloadDataTextInput.setFilters(new InputFilter[]{hexFilter});

        binding.receivePayloadButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (connectionManager == null || !connectionManager.isConnected()) {
                    showToastOnUiThread("Not connected");
                    return;
                }
                new Thread(() -> {
                    byte [] receivedBytes = receiveData();
                    if(receivedBytes == null){
                        showToastOnUiThread("no data in fifo");
                        return;
                    }
                    Log.i("Received", toHexStringWithHexPrefix(receivedBytes));
                    String hexString = bytesToHexString(receivedBytes);
                    getActivity().runOnUiThread(() ->
                            binding.receivePayloadDataTextInput.setText(hexString));
                }).start();
            }
        });

        binding.transferPayloadTxButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                getActivity().runOnUiThread(() ->
                        binding.transmitPayloadDataTextInput.setText(binding.receivePayloadDataTextInput.getText().toString()));
            }
        });


        String[] modulations = getResources().getStringArray(R.array.modulations);
        ArrayAdapter<String> modulationsAdapter = new ArrayAdapter<>(requireContext(), android.R.layout.simple_spinner_dropdown_item, modulations);
        binding.modulationSelector.setAdapter(modulationsAdapter);
        binding.modulationSelector.setOnClickListener(v -> binding.modulationSelector.showDropDown());

        binding.modulationSelector.setOnItemClickListener((parent, view, position, id) -> {
            // Get the selected item
            String selectedItem = (String) parent.getItemAtPosition(position);
            if (connectionManager == null || !connectionManager.isConnected()) {
                showToastOnUiThread("Not connected");
                return;
            }
            new Thread(() -> {
                // Handle the selection
                if ("ASK".equals(selectedItem)) {
                    if(setModulation(MOD_ASK)){
                        showToastOnUiThread("modulation set successfully to ASK");
                    }
                    else
                        showToastOnUiThread("Failed to set modulation");
                } else if ("FSK".equals(selectedItem)) {
                    if(setModulation(MOD_2FSK)){
                        showToastOnUiThread("modulation set successfully to 2FSK");
                    }
                    else
                        showToastOnUiThread("Failed to set modulation");
                }
            }).start();
        });




        String[] preambles = getResources().getStringArray(R.array.preambles);
        ArrayAdapter<String> preamblesAdapter = new ArrayAdapter<>(requireContext(), android.R.layout.simple_spinner_dropdown_item, preambles);
        binding.preambleSelector.setAdapter(preamblesAdapter);
        binding.preambleSelector.setOnClickListener(v -> binding.preambleSelector.showDropDown());

        binding.preambleSelector.setOnItemClickListener((parent, view, position, id) -> {
            if (connectionManager == null || !connectionManager.isConnected()) {
                showToastOnUiThread("Not connected");
                return;
            }
            new Thread(() -> {
                // Handle the selection based on index
                if(setNumPreambleBytes(position)) {
                    showToastOnUiThread("Preamble set successfully to index " + position);
                } else {
                    showToastOnUiThread("Failed to set preamble");
                }
            }).start();
        });

        String[] syncmodes = getResources().getStringArray(R.array.sync_modes);
        ArrayAdapter<String> syncmodeAdapter = new ArrayAdapter<>(requireContext(), android.R.layout.simple_spinner_dropdown_item, syncmodes);
        binding.syncModeSelector.setAdapter(syncmodeAdapter);
        binding.syncModeSelector.setOnClickListener(v -> binding.syncModeSelector.showDropDown());

        binding.syncModeSelector.setOnItemClickListener((parent, view, position, id) -> {
            if (connectionManager == null || !connectionManager.isConnected()) {
                showToastOnUiThread("Not connected");
                return;
            }
            new Thread(() -> {
                // Handle the selection based on index
                if(setSyncMode((byte)position)) {
                    showToastOnUiThread("Sync mode set successfully to index " + position);
                } else {
                    showToastOnUiThread("Failed to set sync mode");
                }
            }).start();
        });

        applyTeslaDefaultsToUi();

        return root;
    }

    @Override
    public void onDestroyView() {
        super.onDestroyView();
        binding = null;
    }




    public void showToastOnUiThread(final String message) {
        if (isAdded() && getActivity() != null) { // Check if Fragment is currently added to its activity
            getActivity().runOnUiThread(() ->
                    Toast.makeText(getContext(), message, Toast.LENGTH_SHORT).show());
        }
    }

    /**
     * The device has no command parser. Every call below is one binary opcode on
     * {@link EmwDevice}; the ASCII helpers this replaced ("cc1101 strobe --cmd=…")
     * spoke the retired ESP32-era protocol, so packet mode never reached the
     * radio at all.
     */
    private EmwDevice device() {
        if (connectionManager == null) {
            return null;
        }
        DeviceConnectionService service = connectionManager.getActiveService();
        return service != null ? new EmwDevice(service) : null;
    }

    private void spiStrobe(byte commandStrobe) {
        EmwDevice dev = device();
        if (dev == null) return;
        try {
            dev.cc1101Strobe(commandStrobe & 0xFF);
        } catch (EmwDevice.DeviceException e) {
            Log.w(TAG, "strobe failed: " + e.getMessage());
        }
    }

    private void writeReg(byte addr, byte data) {
        EmwDevice dev = device();
        if (dev == null) return;
        try {
            dev.cc1101Write(addr & 0xFF, data & 0xFF);
        } catch (EmwDevice.DeviceException e) {
            Log.w(TAG, "register write failed: " + e.getMessage());
        }
    }

    private byte readReg(byte addr) {
        EmwDevice dev = device();
        if (dev == null) return 0;
        try {
            return (byte) dev.cc1101Read(addr & 0xFF);
        } catch (EmwDevice.DeviceException e) {
            Log.w(TAG, "register read failed: " + e.getMessage());
            return 0;
        }
    }

    private boolean setModulationAndPower(byte modulation, int dbm) {
        EmwDevice dev = device();
        if (dev == null) return false;
        int index = -1;
        for (int i = 0; i < EmwDevice.POWER_LEVELS_DBM.length; i++) {
            if (EmwDevice.POWER_LEVELS_DBM[i] == dbm) {
                index = i;
                break;
            }
        }
        if (index < 0) {
            Log.w(TAG, "no PATABLE entry for " + dbm + " dBm");
            return false;
        }
        try {
            dev.cc1101SetModulation(modulation & 0xFF);
            dev.cc1101SetPowerIndex(index);
            return true;
        } catch (EmwDevice.DeviceException e) {
            Log.w(TAG, "modulation/power failed: " + e.getMessage());
            return false;
        }
    }

    /**
     * One opcode. The firmware's {@code cc1101_pkt_send} does SIDLE, SFTX, sets
     * PKTLEN to the payload length, bursts the FIFO and strobes STX, then waits
     * for the radio to return to IDLE — so none of that is repeated here. The
     * old {@code t} dwell existed because the app could not tell when the
     * transmission had drained; the firmware now waits, so it is unused.
     */
    private void sendData(byte[] txBuffer, int size, int t) {
        if (txBuffer == null || size <= 0) {
            return;
        }
        EmwDevice dev = device();
        if (dev == null) return;
        byte[] payload = size != txBuffer.length ? Arrays.copyOf(txBuffer, size) : txBuffer;
        try {
            dev.cc1101PacketSend(payload);
        } catch (EmwDevice.DeviceException e) {
            Log.w(TAG, "packet send failed: " + e.getMessage());
        }
    }

    /** One opcode; the firmware handles RX overflow and re-arms RX afterwards. */
    private byte[] receiveData() {
        EmwDevice dev = device();
        if (dev == null) return null;
        try {
            EmwDevice.Packet packet = dev.cc1101PacketReceive();
            return packet != null ? packet.data : null;
        } catch (EmwDevice.DeviceException e) {
            Log.w(TAG, "packet receive failed: " + e.getMessage());
            return null;
        }
    }

    private void setGDOMode(byte gdo2, byte gdo1, byte gdo0) {
        writeReg(CC1101_IOCFG2, gdo2);
        writeReg(CC1101_IOCFG1, gdo1);
        writeReg(CC1101_IOCFG0, gdo0);
    }

    private void sendInit() {
        EmwDevice dev = device();
        if (dev == null) return;

        // PRESET_PKT_TX is the firmware's fixed-length packet baseline, and it is
        // precisely what the three retired strings did between them: SRES, the
        // default register table, SIDLE/SFTX/SFRX, PKTCTRL1, PKTCTRL0 fixed-length
        // and PKTLEN. Doing it on the device is the point — the register table is
        // not something the two apps should each carry a copy of.
        //
        // It also sets 433.92 MHz, 100 kbps, ASK and +10 dBm. The first, third and
        // fourth are what we want; 100 kbps is NOT, so the overrides below have to
        // come after the preset, never before it. Tesla is 2500 bps.
        try {
            dev.cc1101Preset(EmwDevice.PRESET_PKT_TX);
        } catch (EmwDevice.DeviceException e) {
            Log.w(TAG, "packet preset failed: " + e.getMessage());
            return;
        }

        writeReg(CC1101_PKTCTRL0, PKTCTRL0_PACKET_MODE);
        // PKTLEN is only used in fixed-length packet mode. Set a sane default here so register reads
        // don't show 0x00 after init.
        int defaultPktLen = DEFAULT_TESLA_PAYLOAD.length;
        try {
            String payloadHex = binding != null && binding.transmitPayloadDataTextInput.getText() != null
                    ? binding.transmitPayloadDataTextInput.getText().toString()
                    : "";
            byte[] parsed = convertHexStringToByteArray(payloadHex);
            if (parsed != null && parsed.length > 0) {
                defaultPktLen = parsed.length;
            }
        } catch (Exception ignored) {
        }
        writeReg(CC1101_PKTLEN, (byte) (defaultPktLen & 0xFF));

        // If you need a specific GDO mapping for debug, re-enable and set it here.
        // setGDOMode((byte) 0x2E, (byte) 0x2E, (byte) 0x0D);

        setFrequencyMHz(DEFAULT_FREQ_MHZ);
        setDataRate(DEFAULT_DATARATE_BPS);
        setModulationAndPower(MOD_ASK, DEFAULT_TX_POWER_DBM);

        spiStrobe(CC1101_SIDLE);
        spiStrobe(CC1101_SFTX);
    }

    private void sendInitRx() {
        sendInit();
        spiStrobe(CC1101_SFRX);
        spiStrobe(CC1101_SRX);
    }

    private boolean setFrequencyMHz(double frequencyMHz) {
        EmwDevice dev = device();
        if (dev == null) return false;
        try {
            // The firmware owns the FREQ2/1/0 word and strobes SIDLE + SCAL itself
            // after a carrier change, so neither is repeated here.
            dev.cc1101SetFrequencyHz(Math.round(frequencyMHz * 1e6));
            return true;
        } catch (EmwDevice.DeviceException e) {
            Log.w(TAG, "set frequency failed: " + e.getMessage());
            return false;
        }
    }

    private boolean setDataRate(int bitRate) {
        EmwDevice dev = device();
        if (dev == null) return false;
        try {
            // Firmware solves DRATE_E/DRATE_M. The old app-side search wrote MDMCFG4
            // as a two-byte burst and read it back to confirm; there is no burst
            // opcode on this transport, and the mantissa/exponent maths is exactly
            // the register work that belongs on the device.
            dev.cc1101SetDataRate(bitRate);
            return true;
        } catch (EmwDevice.DeviceException e) {
            Log.w(TAG, "set data rate failed: " + e.getMessage());
            return false;
        }
    }

    private boolean setModulation(byte modulation) {
        EmwDevice dev = device();
        if (dev == null) return false;
        try {
            dev.cc1101SetModulation(modulation & 0xFF);
            return true;
        } catch (EmwDevice.DeviceException e) {
            Log.w(TAG, "set modulation failed: " + e.getMessage());
            return false;
        }
    }

    private boolean setManchesterEncoding(boolean manchester){
        byte mdmcfg2 = readReg(CC1101_MDMCFG2);
        if(manchester){
            mdmcfg2 |= 0b00001000;
        }
        else{
            mdmcfg2 &= 0b11110111;
        }
        writeReg(CC1101_MDMCFG2, mdmcfg2);
        return readReg(CC1101_MDMCFG2) == mdmcfg2;
    }

    private boolean setSyncMode(byte syncmode){
        byte currentValue = readReg(CC1101_MDMCFG2);
        byte mask = 0b00000111;
        currentValue &= ~mask;
        currentValue |= (syncmode);
        writeReg(CC1101_MDMCFG2, currentValue);
        return readReg(CC1101_MDMCFG2) == currentValue;
    }

    private boolean setSyncWord(byte[] syncWord) {
        if (syncWord == null || syncWord.length != 2) {
            return false;
        }
        writeReg(CC1101_SYNC1, syncWord[0]);
        writeReg(CC1101_SYNC0, syncWord[1]);
        return readReg(CC1101_SYNC1) == syncWord[0] && readReg(CC1101_SYNC0) == syncWord[1];
    }

    private boolean setNumPreambleBytes(int index) {
        // MDMCFG1[6:4] = NUM_PREAMBLE.
        if (index < 0 || index > 7) {
            return false;
        }
        byte mdmcfg1 = readReg(CC1101_MDMCFG1);
        mdmcfg1 &= (byte) 0b10001111;
        mdmcfg1 |= (byte) ((index & 0x07) << 4);
        writeReg(CC1101_MDMCFG1, mdmcfg1);
        return readReg(CC1101_MDMCFG1) == mdmcfg1;
    }

    private boolean setDeviation(int deviation) {
        EmwDevice dev = device();
        if (dev == null) return false;
        try {
            dev.cc1101SetDeviationHz(deviation);
            return true;
        } catch (EmwDevice.DeviceException e) {
            Log.w(TAG, "set deviation failed: " + e.getMessage());
            return false;
        }
    }

    private byte[] convertHexStringToByteArray(String hexString) {
        if (hexString == null) {
            return null;
        }
        StringBuilder filtered = new StringBuilder();
        String s0 = hexString.trim();
        for (int i = 0; i < s0.length(); i++) {
            char c = s0.charAt(i);
            if ((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')) {
                filtered.append(c);
            }
        }
        String s = filtered.toString();
        if ((s.length() % 2) != 0) {
            return null;
        }
        byte[] bytes = new byte[s.length() / 2];
        try {
            for (int i = 0; i < s.length(); i += 2) {
                bytes[i / 2] = (byte) Integer.parseInt(s.substring(i, i + 2), 16);
            }
        } catch (NumberFormatException e) {
            Log.w(TAG, "Invalid hex string", e);
            return null;
        }
        return bytes;
    }

    private void applyTeslaDefaultsToUi() {
        getActivity().runOnUiThread(() -> {
            if (binding == null) {
                return;
            }
            if (binding.datarateTextInput.getText() == null || binding.datarateTextInput.getText().toString().trim().isEmpty()) {
                binding.datarateTextInput.setText(String.valueOf(DEFAULT_DATARATE_BPS));
            }
            if (binding.syncwordTextInput.getText() == null || binding.syncwordTextInput.getText().toString().trim().isEmpty()) {
                binding.syncwordTextInput.setText("CB8A");
            }
            if (binding.transmitPayloadDataTextInput.getText() == null || binding.transmitPayloadDataTextInput.getText().toString().trim().isEmpty()) {
                binding.transmitPayloadDataTextInput.setText(bytesToHexString(DEFAULT_TESLA_PAYLOAD));
            }
            binding.modulationSelector.setText("ASK", false);
            binding.preambleSelector.setText("3", false);
            binding.syncModeSelector.setText("16/16 bits", false);
            binding.manchesterSwitch.setChecked(false);
        });
    }

    private boolean sendTeslaFromUi() {
        // Apply a known-good baseline first.
        sendInit();

        // Tesla defaults (user can override the UI inputs; this makes the button self-contained).
        setModulationAndPower(MOD_ASK, DEFAULT_TX_POWER_DBM);
        setManchesterEncoding(false);
        setSyncMode((byte) 2); // "16/16 bits"
        setNumPreambleBytes(1); // "3" preamble bytes

        int dataRate = DEFAULT_DATARATE_BPS;
        try {
            String dr = binding.datarateTextInput.getText() != null ? binding.datarateTextInput.getText().toString().trim() : "";
            if (!dr.isEmpty()) {
                dataRate = Integer.parseInt(dr);
            }
        } catch (Exception ignored) {
        }
        setDataRate(dataRate);

        byte[] syncWord = DEFAULT_TESLA_SYNC_WORD;
        try {
            String sw = binding.syncwordTextInput.getText() != null ? binding.syncwordTextInput.getText().toString().trim() : "";
            byte[] parsed = convertHexStringToByteArray(sw);
            if (parsed != null && parsed.length == 2) {
                syncWord = parsed;
            }
        } catch (Exception ignored) {
        }
        setSyncWord(syncWord);

        byte[] payload = null;
        String payloadHex = binding.transmitPayloadDataTextInput.getText() != null
                ? binding.transmitPayloadDataTextInput.getText().toString()
                : "";
        byte[] raw = convertHexStringToByteArray(payloadHex);
        if (raw == null || raw.length == 0) {
            payload = DEFAULT_TESLA_PAYLOAD;
        } else if (raw.length >= 5 &&
                (raw[0] & 0xFF) == 0xAA && (raw[1] & 0xFF) == 0xAA && (raw[2] & 0xFF) == 0xAA) {
            // If the user pasted a full capture (AA AA AA + sync + payload), strip preamble+sync for packet mode.
            byte[] sw = {raw[3], raw[4]};
            setSyncWord(sw);
            payload = Arrays.copyOfRange(raw, 5, raw.length);
        } else {
            payload = raw;
        }

        if (payload == null || payload.length == 0) {
            return false;
        }
        sendData(payload, payload.length, 300);
        return true;
    }

    private String bytesToHexString(byte[] bytes) {
        if (bytes == null || bytes.length == 0) {
            return "";
        }
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format("%02X", b & 0xFF));
        }
        return sb.toString();
    }

    private String toHexStringWithHexPrefix(byte[] array) {
        if (array == null) {
            return "null";
        }
        StringBuilder hexString = new StringBuilder("[");
        for (int i = 0; i < array.length; i++) {
            String hex = "0x" + Integer.toHexString(array[i] & 0xFF).toUpperCase();
            hexString.append(hex);
            if (i < array.length - 1) {
                hexString.append(", ");
            }
        }
        hexString.append("]");
        return hexString.toString();
    }

}
