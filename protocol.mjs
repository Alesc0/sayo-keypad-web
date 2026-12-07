const REPORT_ID = 0x21;
const REPORT_SIZE = 64;
const ECHO = 0x12;
const READ_INFO = 0x00;
const KEY_RECORD = 0x10;
const SAVE = 0x0d;
const SAVE_PAYLOAD = [0x96, 0x72];
const MODEL_NAMES = new Map([
  [0x003b, "USB-C keypad"],
  [0x103b, "2.4 GHz receiver"],
]);

export const DEVICE_FILTER = {
  vendorId: 0x8089,
  productId: 0x0008,
  usagePage: 0xff11,
  usage: 0x02,
};

export const BUTTON_COUNT = 6;
export const LAYER_OFFSETS = [24, 32];

function checksum(report) {
  let sum = 0;
  for (let offset = 0; offset < REPORT_SIZE; offset += 2) {
    if (offset !== 2) sum += report[offset] | (report[offset + 1] << 8);
  }
  return sum & 0xffff;
}

function sign(report) {
  new DataView(report.buffer).setUint16(2, checksum(report), true);
  return report;
}

function command(id, index = 0, payload = []) {
  const report = new Uint8Array(REPORT_SIZE);
  report.set([REPORT_ID, ECHO, 0, 0, 4 + payload.length, 0, id, index, ...payload]);
  return sign(report);
}

function sameRecord(a, b) {
  return a.every((value, offset) => offset < 8 || value === b[offset]);
}

function withBindings(record, bindings) {
  const updated = record.slice();
  updated[1] = ECHO;
  for (const [layer, usage] of bindings.entries()) {
    if (usage === null) continue;
    if (!Number.isInteger(usage) || usage < 0 || usage > 0x73) {
      throw new Error("Invalid keyboard usage.");
    }
    updated.set([0, 0, 0, 0, 0, usage, 0, 0], LAYER_OFFSETS[layer]);
  }
  return sign(updated);
}

export function acceptsDevice(device) {
  return device.vendorId === DEVICE_FILTER.vendorId
    && device.productId === DEVICE_FILTER.productId
    && device.collections.some((collection) => (
      collection.usagePage === DEVICE_FILTER.usagePage
      && collection.usage === DEVICE_FILTER.usage
      && collection.outputReports.some((report) => report.reportId === REPORT_ID)
    ));
}

export function readBinding(record, layer) {
  const [mode, , , , modifiers, usage, nextKey, lastKey] = record.subarray(
    LAYER_OFFSETS[layer], LAYER_OFFSETS[layer] + 8,
  );
  if (mode === 0 || mode === 0x0a || (mode === 1 && !nextKey && !lastKey)) {
    return { usage, modifiers };
  }
  return null;
}

export class SayoKeypad {
  #device;
  #rejectPending;

  constructor(device) {
    if (!acceptsDevice(device)) throw new Error("This is not a SayoDevice 2x3B configuration interface.");
    this.#device = device;
  }

  get device() {
    return this.#device;
  }

  disconnect() {
    this.#rejectPending?.(new Error("The selected device disconnected."));
  }

  async #exchange(packet) {
    if (this.#rejectPending) throw new Error("The device is busy.");
    const id = packet[6];
    const index = packet[7];
    return new Promise((resolve, reject) => {
      const finish = (error, reply) => {
        if (this.#rejectPending !== cancel) return;
        clearTimeout(timeout);
        this.#device.removeEventListener("inputreport", receive);
        this.#rejectPending = undefined;
        if (error) reject(error);
        else resolve(reply);
      };

      const cancel = (error) => finish(error);
      const receive = (event) => {
        if (event.reportId !== REPORT_ID || event.data.byteLength !== REPORT_SIZE - 1) return;
        const reply = new Uint8Array(REPORT_SIZE);
        reply[0] = event.reportId;
        reply.set(new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength), 1);
        if (reply[1] !== ECHO || reply[6] !== id || (id !== SAVE && reply[7] !== index)) return;
        if (event.data.getUint16(1, true) !== checksum(reply)) {
          finish(new Error("Received a report with an invalid checksum."));
        } else if (reply[5] & 0x40) {
          finish(new Error(id === SAVE ? "The device rejected the save command." : "The device rejected a keymap command."));
        } else {
          finish(null, reply);
        }
      };

      this.#rejectPending = cancel;
      const timeout = setTimeout(() => cancel(new Error("The device stopped responding.")), id === SAVE ? 5000 : 2500);
      this.#device.addEventListener("inputreport", receive);
      Promise.resolve().then(() => this.#device.sendReport(REPORT_ID, packet.subarray(1))).catch(cancel);
    });
  }

  async open() {
    await this.#device.open();
    const info = await this.#exchange(command(READ_INFO));
    const data = new DataView(info.buffer);
    const name = MODEL_NAMES.get(data.getUint16(8, true));
    const firmware = data.getUint16(10, true);
    if (!name || !firmware || data.getUint16(4, true) < 8) {
      throw new Error("This firmware did not identify itself as a supported SayoDevice 2x3B.");
    }
    return { name, firmware, records: await this.readKeymap() };
  }

  async #readRecord(index) {
    const record = await this.#exchange(command(KEY_RECORD, index));
    if (record[4] !== 0x3c || record[5] !== 0 || record[8] !== 1 || record[9] !== 0) {
      throw new Error(`The device returned an unexpected record for button ${index + 1}.`);
    }
    return record;
  }

  async readKeymap() {
    const records = [];
    for (let index = 0; index < BUTTON_COUNT; index++) records.push(await this.#readRecord(index));
    return records;
  }

  async #verify(expected) {
    const actual = await this.readKeymap();
    if (actual.some((record, index) => !sameRecord(record, expected[index]))) {
      throw new Error("The keymap read back from the device differs from the expected bindings.");
    }
    return actual;
  }

  async saveKeymap(snapshot, edits) {
    const originals = await this.readKeymap();
    if (originals.some((record, index) => !sameRecord(record, snapshot[index]))) {
      throw new Error("The device keymap changed. Reset changes and connect again to reload it.");
    }
    const updated = originals.map((record, index) => withBindings(record, edits[index]));
    const changed = updated.map((record, index) => index)
      .filter((index) => !sameRecord(updated[index], originals[index]));
    if (!changed.length) return originals;

    const attempted = [];
    let saveStarted = false;
    try {
      for (const index of changed) {
        attempted.push(index);
        await this.#exchange(updated[index]);
      }
      await this.#verify(updated);
      saveStarted = true;
      await this.#exchange(command(SAVE, 0, SAVE_PAYLOAD));
      return await this.#verify(updated);
    } catch (error) {
      try {
        for (const index of attempted.reverse()) {
          await this.#exchange(withBindings(originals[index], [null, null]));
        }
        await this.#verify(originals);
        if (saveStarted) {
          await this.#exchange(command(SAVE, 0, SAVE_PAYLOAD));
          await this.#verify(originals);
        }
      } catch {
        throw new Error(`${error.message} The original bindings could not be verified. Reconnect and check the device.`);
      }
      throw new Error(`${error.message} The original bindings were restored.`);
    }
  }

  async close() {
    if (this.#device.opened) await this.#device.close();
  }
}
