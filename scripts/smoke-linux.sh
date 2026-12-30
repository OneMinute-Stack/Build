#!/usr/bin/env bash
# Run on a disposable Ubuntu Actions runner. Test AppImage before installing the deb.
set -euo pipefail

if [[ ${1:-} == --window ]]; then
  export BUILD_DISABLE_REPORTS=1
  export HOME="$2" GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1
  mkdir -p "$HOME"
  "$3" &
  pid=$!
  trap 'kill "$pid" 2>/dev/null || true' EXIT
  # A mapped GTK window alone can hide a blank or crashed WebKit process.
  for attempt in {1..30}; do
    sleep 1
    kill -0 "$pid"
    if window=$(xdotool search --onlyvisible --name 'OneMinute Build' | head -1) && [[ -n $window ]]; then
      import -window "$window" "$4"
      if tesseract "$4" stdout --psm 11 2>/dev/null | grep -Ei 'entire product|one workspace'; then
        sleep 3
        kill -0 "$pid"
        exit 0
      fi
    fi
  done
  echo "Onboarding did not render for $3" >&2
  exit 1
fi

product=$(jq -er .productName src-tauri/tauri.conf.json)
bundle=$PWD/src-tauri/target/release/bundle
deb=("$bundle"/deb/*.deb)
image=("$bundle"/appimage/*.AppImage)
[[ ${#deb[@]} == 1 && ${#image[@]} == 1 && -x ${image[0]} ]]
[[ $(dpkg-deb -f "$deb" Architecture) == amd64 ]]
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p smoke
check_package() {
  local root=$1 bin=$1/usr/bin resources="$1/usr/lib/$product"
  local path kind deps
  # Include shared libraries and native helpers added by linuxdeploy.
  while IFS= read -r -d '' path; do
    kind=$(file -b "$path")
    case "$kind" in
      ELF*'x86-64'*) ;;
      ELF*|Mach-O*|PE32*) echo "Unexpected native file: $path ($kind)" >&2; exit 1 ;;
      *) continue ;;
    esac
    if [[ $kind == *'dynamically linked'* ]]; then
      deps=$(LD_LIBRARY_PATH="$root/usr/lib" ldd "$path")
      if grep -q 'not found' <<< "$deps"; then echo "$path: $deps" >&2; exit 1; fi
    fi
  done < <(find "$root" -type f -print0)
  for path in oneminute-build build-node dprint; do
    [[ -x "$bin/$path" ]]
    file -L "$bin/$path" | grep 'ELF 64-bit.*x86-64'
  done
  "$bin/build-node" -e 'console.log(process.version); if (process.platform !== "linux" || process.arch !== "x64") process.exit(1)'
  for path in claude-bridge install-provider youtube-transcript; do
    "$bin/build-node" --check "$resources/agents/$path.mjs"
  done
  for path in src-tauri/formatting/plugins/*.wasm; do
    cmp "$path" "$resources/formatting/plugins/${path##*/}"
  done
  "$bin/dprint" --version
  printf '{"plugins":["%s/formatting/plugins/typescript.wasm"]}\n' "$resources" > "$work/dprint.json"
  echo 'const x=1' | "$bin/dprint" fmt --config "$work/dprint.json" --stdin test.ts | grep 'const x = 1'
}

file "$image" | grep 'ELF 64-bit.*x86-64'
(cd "$work" && "$image" --appimage-extract >/dev/null)
check_package "$work/squashfs-root"
# Voice needs the bundled audio plugins. GPL codecs of the build machine must not be shipped.
plugins="$work/squashfs-root/usr/lib/gstreamer-1.0"
[[ -f $plugins/libgstpulseaudio.so && ! -e $plugins/libgstlibav.so ]]
# The AppImage runtime normally sets APPDIR before the GStreamer hook runs.
APPDIR="$work/squashfs-root" xvfb-run -a dbus-run-session -- bash "$0" --window "$work/image" "$work/squashfs-root/AppRun" smoke/AppImage.png

dpkg-deb -x "$deb" "$work/deb"
check_package "$work/deb"
sudo apt-get install -y "$deb"
xvfb-run -a dbus-run-session -- bash "$0" --window "$work/debian" /usr/bin/oneminute-build smoke/deb.png
