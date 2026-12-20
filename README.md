# Nour Browser

Nour Browser is an experimental desktop browser for Linux and Windows with a customizable home page, Favorites folders, a floating Downloads card, and per-profile appearance settings.

## Run on Windows x64

Download the Windows ZIP from [Releases](https://github.com/nourarch-boop/nour-browser/releases), extract the entire archive, and open **Nour Browser.exe**. See **Windows.txt** in the archive for FFmpeg setup and Google Drive backup configuration.

## Browser VPN on Windows

First build the Windows tab helper from the repository root with the Go version specified by `native/tabvpn/go.mod`. Include the resulting helper and notices when packaging the Electron 45.6 app. Pre-existing release ZIPs may lack the helper or VPN UI.

```powershell
New-Item -ItemType Directory -Force -Path app/tools
go -C native/tabvpn test ./...
go -C native/tabvpn build -trimpath -o ../../app/tools/nour-wireguard.exe .
Copy-Item native/tabvpn/LICENSES.txt app/tools/VPN-LICENSES.txt
node --test tests/vpn-quick.test.cjs tests/proton-setup.test.cjs
```

Open **VPN** and choose a country. **Set up with Proton VPN** opens an isolated account window. Follow [Proton's WireGuard steps](https://protonvpn.com/support/wireguard-configurations) for the same country. When you select **Download**, the window accepts the configuration, removes the temporary download, protects the profile using Electron safeStorage, and connects. Credentials and profiles stay out of Drive sync. Advanced retains manual import for a single-peer WireGuard configuration with an IPv4 server address, IPv4 VPN DNS and a default IPv4 route.

Use the shield to reconnect when off. Right-click it or press **Ctrl+Shift+U** to switch servers or turn off the VPN. A connection left on is retried at startup. New web requests are blocked while verifying, on tunnel failure or if the Cloudflare country check fails. The check runs at connection and about every three minutes afterward. Only the browser's remote web-tab session uses the VPN. The setup window, system, external downloads and Drive sync use their normal connections.

## Install on Linux x64

Download the Linux installer archive from [Releases](https://github.com/nourarch-boop/nour-browser/releases), extract it, and run the installer from the extracted directory.

```bash
./install.sh
```

Open **Nour Browser** from your application menu. The installer requires Bash, curl, unzip, and sha256sum. It downloads pinned Electron and yt-dlp builds directly from their upstream releases and verifies their checksums. Install FFmpeg and Node.js on your system to use the YouTube download feature.

## Profiles and Google Drive

Profiles save Favorites, folders, appearance settings, and passwords locally. To configure an optional Google Drive backup, enable the Drive API in your Google Cloud project and create a desktop OAuth client. Download its JSON file, open **Edit → Account → Select OAuth JSON** to import it (or save it manually as `~/.config/Nour Browser/google-drive-client.json`), and then click **Connect Google Drive**.

Google OAuth configuration and local profile data stay outside this repository. Saved passwords are protected by the system's key store on each computer. With Google Drive connected, a profile's favorites, folders, appearance, and passwords sync with Drive every minute, so another computer connected with the same profile name gets them too. The Drive copy is kept in Drive's hidden app folder, which only your own OAuth client can read.

## Source

The Electron app is in `app/`. The installer uses upstream [Electron](https://github.com/electron/electron) and [yt-dlp](https://github.com/yt-dlp/yt-dlp). The embedded Outfit and Caprasimo font licenses are included in the Home page source.
