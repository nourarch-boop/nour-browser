#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -s)" != Linux || "$(uname -m)" != x86_64 ]]; then
  printf '%s\n' 'This Nour Browser installer requires 64-bit x86 Linux.' >&2
  exit 1
fi
for dependency in curl unzip sha256sum; do
  if ! command -v "$dependency" >/dev/null; then
    printf 'Install %s and run this installer again.\n' "$dependency" >&2
    exit 1
  fi
done

source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
data_dir="${XDG_DATA_HOME:-$HOME/.local/share}"
install_dir="$data_dir/nour-browser"
staging="$(mktemp -d)"
trap 'rm -rf -- "$staging"' EXIT

download() {
  local url="$1" destination="$2" expected="$3"
  curl -fL --retry 2 --silent --show-error "$url" -o "$destination"
  printf '%s  %s\n' "$expected" "$destination" | sha256sum -c -
}

download 'https://github.com/electron/electron/releases/download/v45.6.0/electron-v45.6.0-linux-x64.zip' \
  "$staging/electron.zip" 'eff2a0a09060c5ab97420a0bcc00d23c43e704553f13d5d4407a42ffad6ac772'
unzip -q "$staging/electron.zip" -d "$staging/runtime"
mv "$staging/runtime/electron" "$staging/runtime/nour-browser"
mkdir -p "$staging/runtime/resources/app"
cp -a "$source_dir/app/." "$staging/runtime/resources/app/"
mkdir -p "$staging/runtime/resources/app/tools"
download 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.11.23/yt-dlp_linux' \
  "$staging/runtime/resources/app/tools/yt-dlp" '249ddb058234276bc449b9cd9492aad9f133bda5923c61a9e39983ae114ef17d'
chmod 755 "$staging/runtime/resources/app/tools/yt-dlp"
cp "$source_dir/app/nour-browser.png" "$staging/runtime/nour-browser.png"

mkdir -p "$install_dir" "$data_dir/applications"
cp -a "$staging/runtime/." "$install_dir/"
cat > "$data_dir/applications/nour-browser.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Nour Browser
Comment=Search the web and organize your favorites
Exec="$install_dir/nour-browser"
Icon=$install_dir/nour-browser.png
Terminal=false
Categories=Network;WebBrowser;
StartupWMClass=Nour Browser
DESKTOP
printf '%s\n' 'Nour Browser is installed. Open it from your application menu.'
