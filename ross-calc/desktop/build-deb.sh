#!/bin/sh
# Builds ross-calc_<version>_all.deb (Debian 12/13, Ubuntu 22.04 on; AMD64 and ARM64 alike) into OUT-DIR.
#   sh ross-calc/desktop/build-deb.sh OUT-DIR
# Needs dpkg-deb; makes the PNG icons too if rsvg-convert is there.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-.}
VERSION=$(sed -n 's/^VERSION = "\(.*\)"/\1/p' "$HERE/ross_calc.py")
ROOT=$(mktemp -d)
trap 'rm -rf "$ROOT"' EXIT
install -d "$ROOT/DEBIAN" "$ROOT/usr/bin" "$ROOT/usr/share/ross-calc" "$ROOT/usr/share/applications" \
  "$ROOT/usr/share/icons/hicolor/scalable/apps"
install -m 644 "$HERE/ross_calc.py" "$ROOT/usr/share/ross-calc/ross_calc.py"
printf '#!/bin/sh\nexec /usr/bin/python3 -s /usr/share/ross-calc/ross_calc.py "$@"\n' > "$ROOT/usr/bin/ross-calc"
chmod 755 "$ROOT/usr/bin/ross-calc"
install -m 644 "$HERE/ross-calc.desktop" "$ROOT/usr/share/applications/ross-calc.desktop"
install -m 644 "$HERE/ross-calc.svg" "$ROOT/usr/share/icons/hicolor/scalable/apps/ross-calc.svg"
if command -v rsvg-convert >/dev/null; then
  for n in 48 128 256; do
    install -d "$ROOT/usr/share/icons/hicolor/${n}x${n}/apps"
    rsvg-convert -w $n -h $n "$HERE/ross-calc.svg" -o "$ROOT/usr/share/icons/hicolor/${n}x${n}/apps/ross-calc.png"
  done
fi
{ sed -n '1p' "$HERE/control"; echo "Version: $VERSION"; sed -n '2,$p' "$HERE/control";
  echo "Installed-Size: $(du -sk "$ROOT/usr" | cut -f1)"; } > "$ROOT/DEBIAN/control"
mkdir -p "$OUT"
dpkg-deb --root-owner-group --build -Zxz "$ROOT" "$OUT/ross-calc_${VERSION}_all.deb"
