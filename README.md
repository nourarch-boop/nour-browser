# Nour Browser

Nour Browser is an experimental desktop browser for Linux and Windows with a customizable home page, Favorites folders, a floating Downloads card, and per-profile appearance settings. Its own pages follow one design in Light and Dark; the **Auto**, **Light** and **Dark** buttons on the home page choose the look for that computer, and **Appearance** still offers the colour themes.

## Run on Windows x64

Download the Windows ZIP from [Releases](https://github.com/nourarch-boop/nour-browser/releases), extract the entire archive, and open **Nour Browser.exe**. See **Windows.txt** in the archive for FFmpeg setup and Google Drive backup configuration.

## Torrent support on Windows

For a Windows package with torrent support, put the embeddable x64 Python 3.13.17 distribution in `app/tools/torrent`. Install the Windows x64 `libtorrent==2.1.3` wheel into that same directory and include both projects' license files. The browser enables the torrent controls when the worker interpreter is present. Keep the runtime out of version control.

Use **Ctrl+O** to open a local torrent or **Ctrl+Shift+J** to open the torrent panel. A magnet link can also be pasted into the address bar. Select the destination and files before starting. **Ctrl+J** opens Downloads with progress and a link back to the details. Private trackers may require the original torrent file to obtain metadata. The worker uses a separate network connection outside the browser's tab VPN, so with the VPN on, the browser says so and asks before a torrent starts.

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

Use the shield to reconnect when off. Right-click it or press **Ctrl+Shift+U** to switch servers or turn off the VPN. A connection left on is retried at startup. New web requests are blocked while verifying, on tunnel failure or if the Cloudflare country check fails. The check runs at connection and about every three minutes afterward. The browser's web tabs use the VPN, and so do the home page's website icons and the YouTube lookups and downloads. The setup window, torrents, Drive sync and the rest of the system use their normal connections.

## Install on Linux x64

Download the Linux installer archive from [Releases](https://github.com/nourarch-boop/nour-browser/releases), extract it, and run the installer from the extracted directory.

```bash
./install.sh
```

Open **Nour Browser** from your application menu. The installer requires Bash, curl, unzip, and sha256sum. It downloads pinned Electron and yt-dlp builds directly from their upstream releases and verifies their checksums. Install FFmpeg and Node.js on your system to use the YouTube download feature.

## Profiles and Google Drive

Profiles save Favorites, folders, appearance settings, and passwords locally. To configure an optional Google Drive backup, enable the Drive API in your Google Cloud project and create a desktop OAuth client. Download its JSON file, open **Account** at the top right of the home page and select **Choose OAuth JSON…** to import it (or save it manually as `~/.config/Nour Browser/google-drive-client.json`), and then click **Connect Google Drive**.

Google OAuth configuration and local profile data stay outside this repository. Saved passwords are protected by the system's key store on each computer. With Google Drive connected, a profile's favorites, folders, appearance, and passwords sync with Drive every minute, so another computer connected with the same profile name gets them too. The Drive copy is kept in Drive's hidden app folder, which only your own OAuth client can read.

## Source

The Electron app is in `app/`. The installer uses upstream [Electron](https://github.com/electron/electron) and [yt-dlp](https://github.com/yt-dlp/yt-dlp). The embedded Outfit and Caprasimo font licenses are included in the Home page source. The Inter font and its license are in `app/fonts/`. Shared colours, type and controls are in `app/nour.css`.
