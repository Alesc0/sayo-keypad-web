import assert from "node:assert/strict";
import test from "node:test";

import { DEVICE_FILTER, readBinding, SayoKeypad } from "../protocol.mjs";
import { bindingLabel, F13_PRESET, KEY_LABELS } from "../keys.mjs";

function report(header, body = []) {
  const bytes = new Uint8Array(64);
  bytes.set([0x21, 0x12, 0, 0, ...header]);
  bytes.set(body, 8);
  const words = new DataView(bytes.buffer);
  let sum = 0;
  for (let offset = 0; offset < 64; offset += 2) sum += words.getUint16(offset, true);
  words.setUint16(2, sum & 0xffff, true);
  return bytes;
}

class SimulatedDevice extends EventTarget {
  vendorId = DEVICE_FILTER.vendorId;
  productId = DEVICE_FILTER.productId;
  collections = [{ usagePage: 0xff11, usage: 2, outputReports: [{ reportId: 0x21 }] }];
  opened = false;
  sent = [];
  failWriteIndex = null;
  failSave = false;
  records = Array.from({ length: 6 }, (_, index) => {
    const bytes = report([0x3c, 0, 0x10, index], [1, 0, 0, 0, 0xe2, 4, 0xe2, 4, 8, 7, 8, 7, 100]);
    bytes[29] = bytes[37] = 0x1e + index;
    bytes[45] = 0x50 + index;
    return bytes;
  });

  async open() { this.opened = true; }
  async close() { this.opened = false; }

  async sendReport(id, payload) {
    assert.equal(id, 0x21);
    assert.equal(payload.length, 63);
    const packet = Uint8Array.of(id, ...payload);
    const [length, , command, index] = packet.subarray(4, 8);
    assert.deepEqual(packet, report([length, 0, command, index], packet.subarray(8)));

    this.sent.push({ command, length, index });
    let reply;
    if (command === 0) {
      reply = report([8, 0, 0, 0], [0x3b, 0x10, 0x9a, 8]);
    } else if (command === 0x10 && length === 4) {
      reply = report([0x3c, 0, 0x10, index], this.records[index].subarray(8));
    } else if (command === 0x10 && length === 0x3c) {
      if (this.failWriteIndex === index) {
        this.failWriteIndex = null;
        reply = report([4, 0x40, 0x10, index]);
      } else {
        this.records[index] = packet;
        reply = packet;
      }
    } else {
      assert.equal(command, 0x0d);
      assert.equal(length, 6);
      assert.deepEqual([...packet.subarray(8, 10)], [0x96, 0x72]);
      reply = report([4, this.failSave ? 0x40 : 0, 0x0d, 0]);
      this.failSave = false;
    }

    const buffer = new Uint8Array(68);
    buffer.set(reply.subarray(1), 3);
    const event = new Event("inputreport");
    Object.assign(event, { reportId: 0x21, data: new DataView(buffer.buffer, 3, 63) });
    this.dispatchEvent(event);
  }
}

const blank = () => Array.from({ length: 6 }, () => [null, null]);

test("decode old shortcuts and number-pad and function keys", () => {
  const record = new Uint8Array(64);
  record.set([1, 0, 0, 0, 7, 0x3b, 0, 0], 24);
  assert.equal(bindingLabel(readBinding(record, 0)), "Ctrl+Shift+Alt+F2");
  record[30] = 0x3c;
  assert.equal(readBinding(record, 0), null);
  assert.equal(KEY_LABELS.get(0x62), "Numpad 0");
  assert.deepEqual(F13_PRESET, [0x68, 0x69, 0x6a, 0x6b, 0x6c, 0x6d]);
});

test("read receiver keymap, update selected layers, and save with the firmware payload", async () => {
  const device = new SimulatedDevice();
  const keypad = new SayoKeypad(device);
  const initial = await keypad.open();
  assert.equal(initial.name, "2.4 GHz receiver");
  assert.equal(initial.firmware, 2202);
  assert.equal(initial.records.length, 6);

  const edits = F13_PRESET.map((usage, index) => [usage, index === 0 ? 0 : null]);
  const result = await keypad.saveKeymap(initial.records, edits);
  for (const [index, record] of result.entries()) {
    assert.equal(readBinding(record, 0).usage, F13_PRESET[index]);
    assert.equal(readBinding(record, 1).usage, index === 0 ? 0 : 0x1e + index);
    assert.deepEqual(record.slice(8, 24), initial.records[index].slice(8, 24));
    assert.deepEqual(record.slice(40), initial.records[index].slice(40));
  }
  assert.equal(device.sent.filter(({ command }) => command === 0x0d).length, 1);

  device.sent.length = 0;
  await keypad.saveKeymap(result, blank());
  assert.equal(device.sent.some(({ length }) => length > 4), false);
});

test("refuse to overwrite a binding edited elsewhere since the page loaded", async () => {
  const device = new SimulatedDevice();
  const keypad = new SayoKeypad(device);
  const { records } = await keypad.open();
  device.records[4][29] = 0x68;
  await assert.rejects(() => keypad.saveKeymap(records, blank()), /keymap changed/i);
  assert.equal(device.sent.some(({ length }) => length > 4), false);
});

test("restore originals after a failed key write", async () => {
  const device = new SimulatedDevice();
  const keypad = new SayoKeypad(device);
  const { records } = await keypad.open();
  device.failWriteIndex = 2;
  await assert.rejects(() => keypad.saveKeymap(records, F13_PRESET.map((key) => [key, key])), /restored/i);
  assert.deepEqual(await keypad.readKeymap(), records);
  assert.equal(device.sent.some(({ command }) => command === 0x0d), false);
});

test("restore and persist originals after a failed save", async () => {
  const device = new SimulatedDevice();
  const keypad = new SayoKeypad(device);
  const { records } = await keypad.open();
  device.failSave = true;
  await assert.rejects(() => keypad.saveKeymap(records, F13_PRESET.map((key) => [key, key])), /restored/i);
  assert.deepEqual(await keypad.readKeymap(), records);
  assert.equal(device.sent.filter(({ command }) => command === 0x0d).length, 2);
});
