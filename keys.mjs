const selectKeys = (labels, firstUsage) => labels.map((label, index) => [firstUsage + index, label]);
const functionKeys = Array.from({ length: 24 }, (_, index) => [
  index < 12 ? 0x3a + index : 0x68 + index - 12,
  `F${index + 1}`,
]);

export const KEY_GROUPS = [
  ["Function keys", functionKeys],
  ["Letters", selectKeys([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"], 0x04)],
  ["Numbers", selectKeys([..."1234567890"], 0x1e)],
  ["Navigation and editing", [
    [0x28, "Enter"], [0x29, "Escape"], [0x2a, "Backspace"],
    [0x2b, "Tab"], [0x2c, "Space"], [0x46, "Print Screen"],
    [0x48, "Pause"], [0x49, "Insert"], [0x4a, "Home"],
    [0x4b, "Page Up"], [0x4c, "Delete"], [0x4d, "End"],
    [0x4e, "Page Down"], [0x4f, "Right Arrow"], [0x50, "Left Arrow"],
    [0x51, "Down Arrow"], [0x52, "Up Arrow"], [0x65, "Menu"],
  ]],
  ["Punctuation", [
    [0x2d, "Minus"], [0x2e, "Equals"], [0x2f, "Left Bracket"],
    [0x30, "Right Bracket"], [0x31, "Backslash"], [0x33, "Semicolon"],
    [0x34, "Apostrophe"], [0x35, "Grave Accent"], [0x36, "Comma"],
    [0x37, "Period"], [0x38, "Slash"],
  ]],
  ["Number pad", [
    ...selectKeys(["Divide", "Multiply", "Minus", "Plus", "Enter", ..."1234567890", "Decimal"]
      .map((label) => `Numpad ${label}`), 0x54),
  ]],
];

export const KEY_LABELS = new Map([[0, "Unassigned"], ...KEY_GROUPS.flatMap(([, keys]) => keys)]);
export const F13_PRESET = functionKeys.slice(12, 18).map(([usage]) => usage);

export function bindingLabel(binding) {
  if (!binding) return "Custom action";
  const { usage, modifiers } = binding;
  const names = ["Ctrl", "Shift", "Alt", "Super", "Right Ctrl", "Right Shift", "Right Alt", "Right Super"];
  const parts = names.filter((_, bit) => modifiers & (1 << bit));
  if (usage || !modifiers) parts.push(KEY_LABELS.get(usage) ?? `HID 0x${usage.toString(16).padStart(2, "0")}`);
  return parts.join("+");
}
