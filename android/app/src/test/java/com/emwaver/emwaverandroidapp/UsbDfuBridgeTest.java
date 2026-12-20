/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * SPDX-License-Identifier: MIT
 */

package com.emwaver.emwaverandroidapp;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class UsbDfuBridgeTest {
    @Test
    public void bmRequestTypeEncodesDirectionTypeAndRecipient() {
        // DFU class interface transfers (DNLOAD/CLRSTATUS/ABORT out, GETSTATUS/UPLOAD in)
        assertEquals(0x21, UsbDfuBridge.bmRequestType(false, "class", "interface"));
        assertEquals(0xA1, UsbDfuBridge.bmRequestType(true, "class", "interface"));

        // Standard GET_DESCRIPTOR (device in) and SET_INTERFACE (interface out)
        assertEquals(0x80, UsbDfuBridge.bmRequestType(true, "standard", "device"));
        assertEquals(0x01, UsbDfuBridge.bmRequestType(false, "standard", "interface"));

        // Vendor, endpoint, other, and case insensitivity
        assertEquals(0xC2, UsbDfuBridge.bmRequestType(true, "VENDOR", "Endpoint"));
        assertEquals(0x43, UsbDfuBridge.bmRequestType(false, "vendor", "other"));
    }
}
