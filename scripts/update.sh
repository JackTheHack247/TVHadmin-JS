#!/bin/sh
# Install TVHadmin-JS into TVHeadend, then you refresh Surf.
#
# On the Pi, from this project:
#   sudo sh scripts/update.sh
#
# That copies THIS folder over
# /usr/share/tvheadend/src/webui/static/TVHadmin-JS
#
# GitHub's main zip does not include changes that were never pushed.
# To install that zip anyway:
#   sudo sh scripts/update.sh --github

DEST=/usr/share/tvheadend/src/webui/static/TVHadmin-JS
URL=https://github.com/JackTheHack247/TVHadmin-JS/archive/refs/heads/main.zip

if [ "$(id -u)" -ne 0 ]; then
  exec sudo sh "$0" "$@"
fi

MODE=local
for arg in "$@"; do
  case "$arg" in
    --github) MODE=github ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Use: sudo sh $0" >&2
      echo " or: sudo sh $0 --github" >&2
      exit 2
      ;;
  esac
done

SRC=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd) || exit 1

case "$SRC/" in
  "$DEST/"*)
    echo "This script is inside $DEST. Copy the project somewhere else, then run it." >&2
    exit 1
    ;;
esac

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT

if [ "$MODE" = github ]; then
  if ! command -v unzip >/dev/null 2>&1; then
    echo "unzip is not installed. Run: sudo apt install -y unzip" >&2
    exit 1
  fi
  if ! command -v curl >/dev/null 2>&1; then
    echo "curl is not installed. Run: sudo apt install -y curl" >&2
    exit 1
  fi
  echo "Downloading $URL"
  curl -fL "$URL" -o "$STAGE/TVHadmin-JS.zip"
  unzip -q "$STAGE/TVHadmin-JS.zip" -d "$STAGE"
  SRC="$STAGE/TVHadmin-JS-main"
  if [ ! -f "$SRC/TVHadmin.html" ]; then
    echo "The zip did not contain TVHadmin-JS-main." >&2
    exit 1
  fi
fi

if [ ! -f "$SRC/TVHadmin.html" ]; then
  echo "Cannot find TVHadmin.html in $SRC" >&2
  exit 1
fi

echo "Installing $SRC"
echo "        -> $DEST"
mkdir -p "$(dirname "$DEST")"
rm -rf "$DEST.new"
cp -a "$SRC" "$DEST.new"
rm -rf "$DEST"
mv "$DEST.new" "$DEST"
chmod -R a+rX "$DEST"
chmod +x "$DEST/scripts/"*.sh 2>/dev/null || true

echo ""
echo "Installed."
echo "Pages only: switch to Surf (Ctrl+Alt+F1) and press Ctrl+Shift+R."
echo "start-vlc-helper.sh changed: quit Surf (Ctrl+Q), run startx,"
echo "  then: sh $DEST/scripts/start-vlc-helper.sh"
