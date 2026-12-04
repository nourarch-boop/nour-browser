# Nour Browser

Nour Browser is an experimental desktop browser for Linux and Windows with a customizable home page, Favorites folders, a floating Downloads card, and per-profile appearance settings.

## Run on Windows x64

Download the Windows ZIP from [Releases](https://github.com/nourarch-boop/nour-browser/releases), extract the entire archive, and open **Nour Browser.exe**. See **Windows.txt** in the archive for FFmpeg setup and Google Drive backup configuration.

## Install on Linux x64

Download the Linux installer archive from [Releases](https://github.com/nourarch-boop/nour-browser/releases), extract it, and run the installer from the extracted directory.

```bash
./install.sh
```

Open **Nour Browser** from your application menu. The installer requires Bash, curl, unzip, and sha256sum. It downloads pinned Electron and yt-dlp builds directly from their upstream releases and verifies their checksums. Install FFmpeg and Node.js on your system to use the YouTube download feature.

## Profiles and Google Drive

Profiles save Favorites, folders, and appearance settings locally. To configure an optional Google Drive backup, enable the Drive API in your Google Cloud project and create a desktop OAuth client. Save its downloaded JSON as `~/.config/Nour Browser/google-drive-client.json` or use the equivalent directory under `XDG_CONFIG_HOME`. In the browser, open **Edit → Account → Connect Google Drive**.

Google OAuth configuration and local profile data stay outside this repository. The optional password vault uses a separate passphrase. Preserve that passphrase if you intend to restore its encrypted backup.

## Source

The Electron app is in `app/`. The installer uses upstream [Electron](https://github.com/electron/electron) and [yt-dlp](https://github.com/yt-dlp/yt-dlp). The embedded Outfit and Caprasimo font licenses are included in the Home page source.
