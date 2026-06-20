/*
 * EMWaver provisioning over USB-CDC (Web Serial).
 *
 * Drives the firmware's EMW_OP_WIFI_CONFIG state machine (BEGIN -> FIELD* ->
 * APPLY) to burn Wi-Fi credentials and the EMWaver Air relay base URI into NVS,
 * and reads the device MAC to derive the pairing id the device will dial with.
 */

import { EMW_OPCODES as OP } from "./opcodes.ts";
import type { SerialClient } from "./serial-client.ts";

const textEncoder = new TextEncoder();
// Command lane is 18 bytes; a FIELD packet spends 5 on [op, sub, field, offset, len].
const FIELD_CHUNK = 13;
// The browser-over-USB-CDC transport is command source 5 in the firmware; it
// must claim a transport session with that byte before control commands.
const CDC_SOURCE = OP.EMW_COMMAND_SOURCE_USB_CDC;

/** Claim the device's transport session for this (USB-CDC) source. Control
 *  commands like WIFI_CONFIG are rejected with BUSY until this succeeds. */
async function connectSession(client: SerialClient): Promise<void> {
  const r = await client.sendPacket(
    Uint8Array.from([OP.EMW_OP_TRANSPORT_SESSION, OP.EMW_TRANSPORT_SESSION_CONNECT, CDC_SOURCE]),
  );
  if (!r.ok) throw new Error("device rejected transport-session CONNECT (another transport may hold it)");
}

/** Release the transport session (best-effort; a reboot also clears it). */
async function disconnectSession(client: SerialClient): Promise<void> {
  try {
    await client.sendPacket(
      Uint8Array.from([OP.EMW_OP_TRANSPORT_SESSION, OP.EMW_TRANSPORT_SESSION_DISCONNECT, CDC_SOURCE]),
    );
  } catch {
    /* ignore */
  }
}

export interface ProvisionOptions {
  ssid: string;
  password?: string;
  /** EMWaver Air relay base URI, e.g. ws://192.168.1.42:3922 (optional). */
  relayUrl?: string;
}

async function writeField(client: SerialClient, fieldId: number, text: string): Promise<void> {
  const bytes = textEncoder.encode(text);
  for (let offset = 0; offset < bytes.length; offset += FIELD_CHUNK) {
    const chunk = bytes.subarray(offset, offset + FIELD_CHUNK);
    const packet = new Uint8Array(5 + chunk.length);
    packet[0] = OP.EMW_OP_WIFI_CONFIG;
    packet[1] = OP.EMW_WIFI_CFG_FIELD;
    packet[2] = fieldId;
    packet[3] = offset;
    packet[4] = chunk.length;
    packet.set(chunk, 5);
    const r = await client.sendPacket(packet);
    if (!r.ok) {
      throw new Error(`field 0x${fieldId.toString(16)} write rejected (status 0x${r.status.toString(16)})`);
    }
  }
}

/** Read the device MAC and format the relay pairing id ("air-<mac[3..5]>"),
 *  matching the firmware's build_device_id(). */
export async function readDeviceId(client: SerialClient): Promise<string> {
  const r = await client.sendPacket(Uint8Array.from([OP.EMW_OP_HARDWARE_UID_GET]));
  if (!r.ok || r.payload.length < 6) {
    throw new Error("could not read device MAC over USB");
  }
  const mac = r.payload.subarray(0, 6);
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return `air-${hex(mac[3])}${hex(mac[4])}${hex(mac[5])}`;
}

/** Burn Wi-Fi credentials (and optionally the relay URI) into NVS. */
export async function provisionWifi(client: SerialClient, opts: ProvisionOptions): Promise<void> {
  if (!opts.ssid) throw new Error("SSID is required");

  // Control commands need a claimed session; the whole sequence runs well
  // inside the device's 5s session timeout, so no heartbeat is needed.
  await connectSession(client);
  try {
    const begin = await client.sendPacket(Uint8Array.from([OP.EMW_OP_WIFI_CONFIG, OP.EMW_WIFI_CFG_BEGIN]));
    if (!begin.ok) throw new Error("device rejected wifi-config BEGIN");

    await writeField(client, OP.EMW_WIFI_FIELD_SSID, opts.ssid);
    await writeField(client, OP.EMW_WIFI_FIELD_PASSWORD, opts.password ?? "");
    if (opts.relayUrl) {
      await writeField(client, OP.EMW_WIFI_FIELD_RELAY_URI, opts.relayUrl);
    }

    const apply = await client.sendPacket(Uint8Array.from([OP.EMW_OP_WIFI_CONFIG, OP.EMW_WIFI_CFG_APPLY]));
    if (!apply.ok) throw new Error("device rejected wifi-config APPLY");
  } finally {
    await disconnectSession(client);
  }
}

/** Ask the device to reboot so the new relay URI / Wi-Fi config takes effect.
 *  The device restarts mid-reply, so transport errors after OK are expected. */
export async function rebootDevice(client: SerialClient): Promise<void> {
  try {
    await client.sendPacket(Uint8Array.from([OP.EMW_OP_RESET]), 2000);
  } catch {
    /* device went away as it restarted — expected */
  }
}
