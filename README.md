# Sayo Keypad

[Open the app](https://alesc0.github.io/sayo-keypad-web/) in desktop Chrome, Edge, or another Chromium browser with WebHID.

Sayo Keypad edits the six buttons on a SayoDevice 2x3B and its 2.4 GHz receiver. It runs in the browser over HTTPS. The page talks directly to the hardware and has no backend, telemetry, or external dependencies.

1. Click **Connect device** and select the keypad or receiver.
2. Choose a layer and set each button to a single key. **Use F13–F18** fills the six buttons in row order.
3. Click **Save to device**. The app reads back the new assignments after saving.

The two endpoints store separate keymaps. If both are connected, unplug the one you don’t want to edit. The app identifies the selected endpoint after connecting. To use the same assignments in both modes, repeat the save on the other endpoint.

## Linux setup

If WebHID cannot open the device, download [the udev rule](linux/70-sayodevice-2x3b.rules) from this repository and run these commands from the download directory.

```sh
sudo install -m 0644 70-sayodevice-2x3b.rules /etc/udev/rules.d/70-sayodevice-2x3b.rules
sudo udevadm control --reload-rules
```

Unplug and replug the keypad or receiver. The rule grants the active desktop user access to the configuration interface for USB ID `8089:0008`.

On Linux desktops that interpret F13–F24 as multimedia keys, enable the keyboard layout option **Use F13–F24 as usual function keys**. On Plasma this is under **Keyboard → Advanced**.

## Compatibility

The app supports the SayoDevice 2x3B model codes `0x003b` (USB-C) and `0x103b` (2.4 GHz receiver). The protocol was checked on firmware 2202. It edits individual slots on the two default layers and preserves other layers and device settings. Existing macros are shown as custom actions or as their shortcut when it can be decoded. Selecting a key for that button replaces the action on the selected layer.

## Hosting and development

GitHub Pages serves the static files from `main` at the repository root. To host a fork, choose **Settings → Pages → Deploy from a branch**, then select **main** and **/(root)**.

Open through HTTPS, or use localhost for development.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
node --test
```
