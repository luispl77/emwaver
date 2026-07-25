/*
 * DfuSe over WebUSB — the recovery path for an EMWaver board.
 *
 * The STM32F042G6 has 32 KB of flash and the application already fills most of
 * it, so there is no room for a bootloader that could accept an update over the
 * normal USB-MIDI link. Every update therefore goes through the chip's ROM DFU
 * mode, which is entered by erasing the start of flash — destructive by design,
 * and the reason this page exists at all.
 *
 * WebUSB does control transfers, which is all DFU needs, and Chrome ships it on
 * desktop *and* Android. One implementation covers both. iOS has no WebUSB and
 * no USB device access at all, so an iPhone can never perform this step; the
 * iOS app links here for the user to open elsewhere.
 *
 * Ported from crates/emwaver-dfu (the most correct of the old implementations).
 * Three things the retired Android version got wrong are deliberately not
 * carried over:
 *
 *   1. It rode endpoint 0 without claiming an interface. WebUSB requires
 *      open -> selectConfiguration -> claimInterface, and wIndex must be that
 *      interface's number — discovered by class 0xFE / subclass 0x01, never
 *      hardcoded to 0.
 *   2. It slept bwPollTimeout once and then hard-failed. Real devices need to
 *      be polled until they leave the busy state.
 *   3. It treated a stalled UPLOAD as fatal. Some stacks simply do not support
 *      read-back; degrade to "cannot verify" instead.
 */

/** The STM32 ROM bootloader's USB identity. */
export const DFU_VENDOR_ID = 0x0483;
export const DFU_PRODUCT_ID = 0xdf11;

/** The application's identity, for telling the user the board is not in DFU yet. */
export const RUN_MODE_VENDOR_ID = 0x0483;
export const RUN_MODE_PRODUCT_ID = 0x5740;

const DFU_INTERFACE_CLASS = 0xfe;
const DFU_INTERFACE_SUBCLASS = 0x01;

// DFU class requests.
const DFU_DETACH = 0x00;
const DFU_DNLOAD = 0x01;
const DFU_UPLOAD = 0x02;
const DFU_GETSTATUS = 0x03;
const DFU_CLRSTATUS = 0x04;
const DFU_ABORT = 0x06;

// DfuSe (ST's extension) commands, sent as the payload of a DNLOAD to block 0.
const DFUSE_SET_ADDRESS = 0x21;
const DFUSE_MASS_ERASE = 0x41;

/** DfuSe writes start at block 2; blocks 0 and 1 are the command channel. */
const FIRST_DATA_BLOCK = 2;

/** ST's DfuSe transfer size for this part. */
export const BLOCK_SIZE = 2048;

/** Application flash base on the STM32F042. */
export const FLASH_BASE = 0x08000000;

/** dfuDNLOAD-IDLE etc. — the states that mean "still working". */
const STATE_DFU_DOWNLOAD_BUSY = 4;
const STATE_DFU_MANIFEST = 7;
const STATE_DFU_ERROR = 10;

/** Give up rather than poll forever on a wedged device. */
const MAX_POLL_MS = 60_000;

export interface DfuStatus {
  status: number;
  pollTimeoutMs: number;
  state: number;
}

export interface FlashProgress {
  phase: "erasing" | "writing" | "verifying" | "done";
  written: number;
  total: number;
  message?: string;
}

export class DfuError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DfuError";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** True when this browser can talk to USB devices at all. */
export function isWebUsbAvailable(): boolean {
  return typeof navigator !== "undefined" && "usb" in navigator;
}

/**
 * A board in DFU mode has no application running, so there is nothing to ask
 * about version or board type — the device is identified purely by its USB ids.
 */
export async function requestDfuDevice(): Promise<USBDevice> {
  if (!isWebUsbAvailable()) {
    throw new DfuError("This browser cannot access USB devices. Use Chrome or Edge, on desktop or Android.");
  }
  return navigator.usb.requestDevice({
    filters: [
      { vendorId: DFU_VENDOR_ID, productId: DFU_PRODUCT_ID },
      // Offered so a board that is still running its application can be
      // recognised and explained, rather than simply not appearing.
      { vendorId: RUN_MODE_VENDOR_ID, productId: RUN_MODE_PRODUCT_ID },
    ],
  });
}

export function isInDfuMode(device: USBDevice): boolean {
  return device.vendorId === DFU_VENDOR_ID && device.productId === DFU_PRODUCT_ID;
}

interface DfuInterface {
  configuration: number;
  interfaceNumber: number;
  alternate: number;
}

/**
 * Find the DFU interface by its class codes. The Android implementation assumed
 * interface 0, which happens to be true on this part and would break on any
 * other.
 */
function findDfuInterface(device: USBDevice): DfuInterface {
  for (const configuration of device.configurations) {
    for (const iface of configuration.interfaces) {
      for (const alternate of iface.alternates) {
        if (
          alternate.interfaceClass === DFU_INTERFACE_CLASS &&
          alternate.interfaceSubclass === DFU_INTERFACE_SUBCLASS
        ) {
          return {
            configuration: configuration.configurationValue,
            interfaceNumber: iface.interfaceNumber,
            alternate: alternate.alternateSetting,
          };
        }
      }
    }
  }
  throw new DfuError("No DFU interface found on this device.");
}

/**
 * An open DFU session. Every control transfer targets the claimed interface,
 * which is what `wIndex` carries.
 */
export class DfuSession {
  private constructor(
    private readonly device: USBDevice,
    private readonly iface: DfuInterface,
  ) {}

  static async open(device: USBDevice): Promise<DfuSession> {
    if (!isInDfuMode(device)) {
      throw new DfuError(
        "This board is running its application, not the bootloader. Put it in Update Mode first.",
      );
    }

    await device.open();
    const iface = findDfuInterface(device);
    if (device.configuration?.configurationValue !== iface.configuration) {
      await device.selectConfiguration(iface.configuration);
    }
    await device.claimInterface(iface.interfaceNumber);
    if (iface.alternate !== 0) {
      await device.selectAlternateInterface(iface.interfaceNumber, iface.alternate);
    }

    const session = new DfuSession(device, iface);
    // A previous aborted session can leave the device in an error state; clear
    // it so the first real command is not rejected.
    await session.clearErrorIfNeeded();
    return session;
  }

  async close(): Promise<void> {
    try {
      await this.device.releaseInterface(this.iface.interfaceNumber);
    } catch {
      // The device may already be gone (it resets after a successful flash).
    }
    try {
      await this.device.close();
    } catch {
      // Same.
    }
  }

  // ---------------------------------------------------------------
  // Class requests
  // ---------------------------------------------------------------

  private async getStatus(): Promise<DfuStatus> {
    const result = await this.device.controlTransferIn(
      {
        requestType: "class",
        recipient: "interface",
        request: DFU_GETSTATUS,
        value: 0,
        index: this.iface.interfaceNumber,
      },
      6,
    );
    if (result.status !== "ok" || !result.data || result.data.byteLength < 6) {
      throw new DfuError("Device did not report its status.");
    }
    const data = result.data;
    return {
      status: data.getUint8(0),
      // bwPollTimeout is 24-bit little-endian across bytes 1..3.
      pollTimeoutMs: data.getUint8(1) | (data.getUint8(2) << 8) | (data.getUint8(3) << 16),
      state: data.getUint8(4),
    };
  }

  private async clearStatus(): Promise<void> {
    await this.device.controlTransferOut({
      requestType: "class",
      recipient: "interface",
      request: DFU_CLRSTATUS,
      value: 0,
      index: this.iface.interfaceNumber,
    });
  }

  private async clearErrorIfNeeded(): Promise<void> {
    const status = await this.getStatus();
    if (status.state === STATE_DFU_ERROR) {
      await this.clearStatus();
    }
  }

  async abort(): Promise<void> {
    await this.device.controlTransferOut({
      requestType: "class",
      recipient: "interface",
      request: DFU_ABORT,
      value: 0,
      index: this.iface.interfaceNumber,
    });
  }

  private async download(block: number, data: BufferSource | undefined): Promise<void> {
    const result = await this.device.controlTransferOut(
      {
        requestType: "class",
        recipient: "interface",
        request: DFU_DNLOAD,
        value: block,
        index: this.iface.interfaceNumber,
      },
      data,
    );
    if (result.status !== "ok") {
      throw new DfuError(`Download to block ${block} was rejected by the device.`);
    }
  }

  /**
   * Wait for the device to finish the operation it was just given.
   *
   * The device tells us how long to wait, but a single sleep is not enough:
   * erase in particular reports a short timeout and then stays busy. Poll until
   * it is idle, bounded so a wedged board cannot hang the page.
   */
  private async waitForIdle(what: string): Promise<void> {
    const deadline = Date.now() + MAX_POLL_MS;

    let status = await this.getStatus();
    while (status.state === STATE_DFU_DOWNLOAD_BUSY || status.state === STATE_DFU_MANIFEST) {
      if (Date.now() > deadline) {
        throw new DfuError(`The device is still busy after ${what}; giving up.`);
      }
      await sleep(Math.max(status.pollTimeoutMs, 5));
      status = await this.getStatus();
    }

    if (status.state === STATE_DFU_ERROR || status.status !== 0) {
      await this.clearStatus();
      throw new DfuError(`The device reported error ${status.status} during ${what}.`);
    }
  }

  // ---------------------------------------------------------------
  // DfuSe operations
  // ---------------------------------------------------------------

  async massErase(): Promise<void> {
    await this.download(0, Uint8Array.of(DFUSE_MASS_ERASE));
    await this.waitForIdle("erase");
  }

  async setAddressPointer(address: number): Promise<void> {
    const command = new Uint8Array(5);
    command[0] = DFUSE_SET_ADDRESS;
    command[1] = address & 0xff;
    command[2] = (address >> 8) & 0xff;
    command[3] = (address >> 16) & 0xff;
    command[4] = (address >> 24) & 0xff;
    await this.download(0, command);
    await this.waitForIdle("addressing");
  }

  async writeBlock(index: number, chunk: Uint8Array): Promise<void> {
    await this.download(FIRST_DATA_BLOCK + index, chunk);
    await this.waitForIdle("writing");
  }

  /**
   * Read a block back. Some stacks stall UPLOAD entirely; the caller treats
   * null as "this device cannot be verified" rather than as a failure.
   */
  async readBlock(index: number, length: number): Promise<Uint8Array | null> {
    try {
      const result = await this.device.controlTransferIn(
        {
          requestType: "class",
          recipient: "interface",
          request: DFU_UPLOAD,
          value: FIRST_DATA_BLOCK + index,
          index: this.iface.interfaceNumber,
        },
        length,
      );
      if (result.status !== "ok" || !result.data) {
        return null;
      }
      return new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength);
    } catch {
      return null;
    }
  }

  /** Leave DFU and start the freshly written application. */
  async leaveDfu(): Promise<void> {
    // A zero-length download followed by GETSTATUS is DfuSe's "manifest and
    // reset". The device disappears from the bus, so errors here are expected.
    try {
      await this.download(0, undefined);
      await this.getStatus();
    } catch {
      // The board reset before answering, which is the success case.
    }
  }
}

/**
 * Erase, write, and (where the device allows it) verify.
 *
 * The board resets into the new application when this returns.
 */
export async function flashFirmware(
  device: USBDevice,
  firmware: Uint8Array,
  onProgress?: (progress: FlashProgress) => void,
): Promise<{ verified: boolean }> {
  if (firmware.byteLength === 0) {
    throw new DfuError("The firmware file is empty.");
  }

  const session = await DfuSession.open(device);
  const total = firmware.byteLength;
  const blocks = Math.ceil(total / BLOCK_SIZE);
  let verified = true;

  try {
    onProgress?.({ phase: "erasing", written: 0, total, message: "Erasing flash…" });
    await session.massErase();
    await session.setAddressPointer(FLASH_BASE);

    for (let index = 0; index < blocks; index++) {
      const start = index * BLOCK_SIZE;
      const chunk = firmware.subarray(start, Math.min(start + BLOCK_SIZE, total));
      await session.writeBlock(index, chunk);
      onProgress?.({
        phase: "writing",
        written: Math.min(start + chunk.byteLength, total),
        total,
      });
    }

    onProgress?.({ phase: "verifying", written: total, total, message: "Verifying…" });
    await session.abort();
    await session.setAddressPointer(FLASH_BASE);

    for (let index = 0; index < blocks; index++) {
      const start = index * BLOCK_SIZE;
      const expected = firmware.subarray(start, Math.min(start + BLOCK_SIZE, total));
      const actual = await session.readBlock(index, expected.byteLength);
      if (actual === null) {
        // This device does not support read-back. The write itself succeeded.
        verified = false;
        break;
      }
      for (let i = 0; i < expected.byteLength; i++) {
        if (actual[i] !== expected[i]) {
          throw new DfuError(`Verification failed at byte ${start + i}.`);
        }
      }
    }

    await session.leaveDfu();
    onProgress?.({ phase: "done", written: total, total });
    return { verified };
  } finally {
    await session.close();
  }
}
