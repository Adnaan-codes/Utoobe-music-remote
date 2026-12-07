# Utoobe Music Remote

Control YouTube Music playing on your PC from your phone. It works over the internet through a free Cloudflare Tunnel, so your phone doesn't need to be on the same Wi-Fi.

Features: play/pause, next/previous, seek, volume, shuffle, search, play any result, and a live queue you can jump around in.

## Download

just download the latest version from the releases page zip on your pc.

## Requirements

Windows PC (the one that plays the music) with:

- [Node.js 18 or newer](https://nodejs.org)
- [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/). Install it by running `winget install Cloudflare.cloudflared` in a terminal.
- [Pear Desktop](https://github.com/pear-devs/pear-desktop) (formerly th-ch/youtube-music) with the **API Server** plugin turned on. Leave the plugin's authentication off.

Any phone with a modern browser.

## First-time setup

1. Install the requirements above.
2. Open Pear Desktop and enable the **API Server** plugin.
3. Unzip the release and double-click **`start-remote.bat`**.
4. When asked, type a **control token**, or press Enter for a random one.
   - Use at least 8 characters: letters, numbers, `-` or `_`.
   - It works like a password, so don't share it.
   - It's saved in `token.txt` and reused next time.
5. Wait a few seconds. The window shows your **server address** and **control token**.

The first run also installs dependencies automatically.

## Connect your phone

1. Open the remote page on your phone: https://adnaan-codes.github.io/Utoobe-music-remote/
2. Paste the **server address** (it looks like `https://something.trycloudflare.com`) and your **control token**.
3. Tap **Save & Connect**.

The phone remembers the token. You'll see "Playback device online" once connected.

## Using it day to day

1. Start Pear Desktop and play some music.
2. Double-click `start-remote.bat`.
3. The server address changes every time you start it (free Cloudflare tunnels get a new address on each run). The new one is copied to your PC clipboard, so send it to your phone, tap the ⚙️ button, paste it in, and tap Save.
4. Keep the **YTM Remote Server** and **Cloudflare Tunnel** windows open while you listen. Close them to stop everything.

## Changing your token

Delete `token.txt` and run `start-remote.bat` again. You'll be asked for a new one. Then update the token on your phone through the ⚙️ button.

## Troubleshooting

| Problem | Fix |
|---|---|
| "Could not find the tunnel address" | Check `tunnel.log`. Make sure `cloudflared` is installed and on your PATH, then retry. |
| Phone says "Connection error" | The address is probably stale. Copy the newest one from the launcher window. |
| "Playback device offline" | Pear Desktop isn't running, or the API Server plugin is off. |
| Buttons do nothing | Confirm the API Server plugin is on, with authentication disabled, on its default port (26538). |
| Node or cloudflared "not found" | Close the window and reopen it after installing, so the PATH refreshes. |

## Security

- Anyone with both your tunnel address and your token can control your music, so keep the token private.
- The tunnel address is random and only exists while the launcher is running.
- Don't share screenshots that show the address and token together.

## Advanced

- **Permanent address:** you can use a [named Cloudflare tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) instead of the free quick tunnel. It needs a free Cloudflare account and a domain, but the address never changes. Edit the `cloudflared` line in `start-remote.bat` to use it.
- **Different port or Pear Desktop address:** set the `PORT` and `YTM_BASE` environment variables before running `npm start`.

## Files

| File | Purpose |
|---|---|
| `start-remote.bat` | One-click launcher: sets the token, starts the server and tunnel |
| `local-server.js` | Local server that talks to Pear Desktop's API |
| `index.html` | The phone remote page |
| `package.json` | Dependency list (just `ws`) |
