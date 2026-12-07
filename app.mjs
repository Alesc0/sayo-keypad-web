import { acceptsDevice, BUTTON_COUNT, DEVICE_FILTER, readBinding, SayoKeypad } from "./protocol.mjs";
import { bindingLabel, F13_PRESET, KEY_GROUPS, KEY_LABELS } from "./keys.mjs";

const connectButton = document.querySelector("#connect");
const layerSelect = document.querySelector("#layer");
const keypad = document.querySelector("#keypad");
const buttons = document.querySelector("#buttons");
const presetButton = document.querySelector("#preset");
const resetButton = document.querySelector("#reset");
const saveButton = document.querySelector("#save");
const deviceTitle = document.querySelector("#device-title");
const deviceDetail = document.querySelector("#device-detail");
const status = document.querySelector("#status");
const keyTemplate = document.querySelector("#key-template");

const webHid = navigator.hid;
let connection;
let loaded;
let busy = false;

function emptyEdits() {
  return Array.from({ length: BUTTON_COUNT }, () => [null, null]);
}

let edits = emptyEdits();

function layers() {
  return layerSelect.value === "both" ? [0, 1] : [Number(layerSelect.value)];
}

function setStatus(message, kind = "") {
  status.textContent = message;
  status.dataset.kind = kind;
}

function savedBinding(index, layer) {
  return readBinding(loaded.records[index], layer);
}

function activeBinding(index, layer) {
  const usage = edits[index][layer];
  return usage === null ? savedBinding(index, layer) : { usage, modifiers: 0 };
}

function editButton(index, value) {
  for (const layer of layers()) {
    const saved = savedBinding(index, layer);
    edits[index][layer] = value === "" || (saved?.usage === Number(value) && !saved.modifiers)
      ? null
      : Number(value);
  }
  render();
}

const editors = Array.from({ length: BUTTON_COUNT }, (_, index) => {
  const key = keyTemplate.content.firstElementChild.cloneNode(true);
  const label = key.querySelector("label");
  const select = key.querySelector("select");
  const hint = key.querySelector("p");
  select.id = `key-${index + 1}`;
  hint.id = `binding-${index + 1}`;
  select.setAttribute("aria-describedby", hint.id);
  label.htmlFor = select.id;
  label.textContent = `Button ${index + 1}`;
  select.add(new Option("—", ""));
  select.add(new Option("Unassigned", "0"));
  for (const [title, options] of KEY_GROUPS) {
    const group = document.createElement("optgroup");
    group.label = title;
    for (const [usage, name] of options) group.append(new Option(name, String(usage)));
    select.append(group);
  }
  select.addEventListener("change", () => editButton(index, select.value));
  buttons.append(key);
  return { select, hint };
});

function render() {
  const dirty = edits.some((binding) => binding.some((usage) => usage !== null));
  connectButton.disabled = !webHid || busy || dirty;
  connectButton.textContent = loaded ? "Switch / reload device" : "Connect device";
  layerSelect.disabled = !loaded || busy;
  keypad.disabled = !loaded || busy;
  presetButton.disabled = !loaded || busy;
  resetButton.disabled = !dirty || busy;
  saveButton.disabled = !loaded || !dirty || busy;

  for (const [index, { select, hint }] of editors.entries()) {
    const [placeholder] = select.options;
    if (!loaded) {
      placeholder.textContent = "—";
      select.value = "";
      hint.textContent = "";
      continue;
    }

    const selected = layers();
    const [first, second] = selected.map((layer) => activeBinding(index, layer));
    const bindingsDiffer = selected.length === 2
      && (first?.usage !== second?.usage || first?.modifiers !== second?.modifiers || !first || !second);
    const value = !bindingsDiffer && !first?.modifiers && KEY_LABELS.has(first?.usage) ? String(first.usage) : "";
    const changed = selected.some((layer) => edits[index][layer] !== null);
    placeholder.textContent = changed || bindingsDiffer ? "Keep saved bindings" : bindingLabel(first);
    placeholder.hidden = value !== "" && !changed;
    select.value = value;
    hint.textContent = changed || bindingsDiffer
      ? `Saved: ${selected.map((layer) => bindingLabel(savedBinding(index, layer))).join(" / ")}`
      : "";
  }
}

function updateHeader() {
  deviceTitle.textContent = loaded?.name ?? "No device connected";
  deviceDetail.textContent = loaded
    ? `SayoDevice 2x3B · firmware ${loaded.firmware}`
    : "Choose the USB-C keypad or its wireless receiver.";
}

const useDevice = (callback) => navigator.locks
  ? navigator.locks.request("sayo-keypad-config", callback)
  : callback();

connectButton.addEventListener("click", async () => {
  busy = true;
  render();
  try {
    const known = loaded ? [] : (await webHid.getDevices()).filter(acceptsDevice);
    const devices = known.length === 1 ? known : await webHid.requestDevice({ filters: [DEVICE_FILTER] });
    if (!devices.length) {
      setStatus("No device selected.");
      return;
    }
    const device = devices.find(acceptsDevice);
    if (!device) throw new Error("Choose the SayoDevice 2x3B configuration interface.");

    await connection?.close();
    loaded = undefined;
    connection = new SayoKeypad(device);
    const opening = connection;
    updateHeader();
    setStatus("Reading device bindings…");
    const result = await useDevice(() => opening.open());
    if (connection !== opening) return;
    loaded = result;
    edits = emptyEdits();
    setStatus("Device connected.", "success");
  } catch (error) {
    if (!loaded) {
      await connection?.close().catch(() => {});
      connection = undefined;
    }
    const message = error.name === "NotAllowedError" || error.name === "NetworkError"
      ? "The browser could not open the device. Check the Linux access rule in Connection help."
      : error.message;
    setStatus(message, "error");
  } finally {
    busy = false;
    updateHeader();
    render();
  }
});

layerSelect.addEventListener("change", render);

presetButton.addEventListener("click", () => {
  for (const [index, usage] of F13_PRESET.entries()) {
    for (const layer of layers()) {
      const saved = savedBinding(index, layer);
      edits[index][layer] = saved?.usage === usage && !saved.modifiers ? null : usage;
    }
  }
  render();
});

resetButton.addEventListener("click", () => {
  edits = emptyEdits();
  setStatus("Unsaved changes cleared.");
  render();
});

saveButton.addEventListener("click", async () => {
  busy = true;
  render();
  setStatus("Saving and verifying device bindings…");
  const saving = connection;
  const { records: snapshot } = loaded;
  try {
    const records = await useDevice(() => saving.saveKeymap(snapshot, edits));
    if (connection !== saving) return;
    loaded.records = records;
    edits = emptyEdits();
    setStatus(`Bindings saved and verified on the ${loaded.name}.`, "success");
  } catch (error) {
    if (connection === saving) setStatus(error.message, "error");
  } finally {
    busy = false;
    render();
  }
});

webHid?.addEventListener("disconnect", ({ device }) => {
  if (device !== connection?.device) return;
  connection.disconnect();
  connection = undefined;
  loaded = undefined;
  edits = emptyEdits();
  updateHeader();
  setStatus("Device disconnected. Connect it again to read its current bindings.", "error");
  render();
});

if (!webHid) setStatus("WebHID is unavailable. Open the HTTPS site in desktop Chrome or Edge.", "error");
render();
