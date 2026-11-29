#!/bin/sh
# RW-Draft as a Debian package (Architecture: all: the same package for AMD64 and ARM64).
#   sh desktop/build-deb.sh [OUT-DIR]      (run from the repository: the web app is the repository itself)
# Needs: dpkg-deb. The package needs: python3-gi, gir1.2-gtk-3.0, gir1.2-webkit2-4.1 (Debian 12 and 13, Ubuntu 22.04 on).
set -eu
TOP=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-$TOP/output}
VER=$(sed -n 's/.*CACHE *=.*-d\([0-9][0-9.]*\)".*/\1/p' "$TOP/sw.js" | head -n 1)
[ -n "$VER" ] || VER=$(sed -n 's/.*"version": *"\([0-9.]*\)".*/\1/p' "$TOP/manifest.webmanifest" | head -n 1)
[ -n "$VER" ] || VER=1.0.0
DV="$VER-1"
mkdir -p "$OUT"
T=$(mktemp -d)
D=$T/rw-draft
mkdir -p $D/DEBIAN $D/usr/bin $D/usr/share/rw-draft/app $D/usr/share/applications $D/usr/share/doc/rw-draft \
         $D/usr/share/icons/hicolor/192x192/apps $D/usr/share/icons/hicolor/512x512/apps
# the web app: everything the site serves, without the repository's own bits
for f in "$TOP"/*; do
  case "$(basename "$f")" in desktop|output|README.md|LICENSE*) continue ;; esac
  cp -r "$f" $D/usr/share/rw-draft/app/
done
install -m 755 "$TOP/desktop/rw-draft.py" $D/usr/share/rw-draft/rw-draft.py
install -m 644 "$TOP/desktop/bridge.js" $D/usr/share/rw-draft/bridge.js
echo "$VER" > $D/usr/share/rw-draft/VERSION
printf '#!/bin/sh\nexec /usr/bin/python3 /usr/share/rw-draft/rw-draft.py "$@"\n' > $D/usr/bin/rw-draft
chmod 755 $D/usr/bin/rw-draft
install -m 644 "$TOP/desktop/rw-draft.desktop" $D/usr/share/applications/rw-draft.desktop
install -m 644 "$TOP/icons/icon-192.png" $D/usr/share/icons/hicolor/192x192/apps/rw-draft.png
install -m 644 "$TOP/icons/icon-512.png" $D/usr/share/icons/hicolor/512x512/apps/rw-draft.png
cat > $D/usr/share/doc/rw-draft/copyright <<CP
RW-Draft. Copyright Jacob Ross. All rights reserved.
CP
find $D -type d -exec chmod 755 {} +
find $D/usr/share -type f -exec chmod 644 {} +
chmod 755 $D/usr/share/rw-draft/rw-draft.py $D/usr/bin/rw-draft
cat > $D/DEBIAN/control <<CTL
Package: rw-draft
Version: $DV
Architecture: all
Maintainer: Jacob Ross
Depends: python3 (>= 3.9), python3-gi, gir1.2-gtk-3.0, gir1.2-webkit2-4.1
Section: editors
Priority: optional
Installed-Size: $(du -sk $D/usr | cut -f1)
Homepage: https://rosswriter.github.io/RW-Draft/
Description: RossDraft in Ross Writer's look, as a desktop program
 RW-Draft: Ross Writer and Scrivener projects, notes and Word documents,
 in a window of its own that works with no internet connection. Folders
 and files are opened with Debian's own file dialogs.
CTL
cat > $D/DEBIAN/postinst <<'PI'
#!/bin/sh
set -e
command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
command -v update-desktop-database >/dev/null && update-desktop-database -q || true
PI
chmod 755 $D/DEBIAN/postinst
dpkg-deb --root-owner-group --build $D "$OUT/rw-draft_${DV}_all.deb" >/dev/null
rm -rf "$T"
echo "$OUT/rw-draft_${DV}_all.deb"
