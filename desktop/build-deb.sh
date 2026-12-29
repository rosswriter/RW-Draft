#!/bin/sh
# RW-Draft as a Debian package (Architecture: all: the same package for AMD64 and ARM64).
#   sh desktop/build-deb.sh [OUT-DIR]      (run from the repository: the web app is the repository itself)
#   sh desktop/build-deb.sh OUT-DIR V9-APP-DIR v9     Ross Note V9 (tools/build_v9.py made V9-APP-DIR), the same way
# Needs: dpkg-deb. The package needs: python3-gi, gir1.2-gtk-3.0, gir1.2-webkit2-4.1 (Debian 12 and 13, Ubuntu 22.04 on).
set -eu
TOP=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-$TOP/output}
WEB=${2:-$TOP}
EDITION=${3:-rwdraft}
if [ "$EDITION" = v9 ]; then
  PKG=ross-note-v9; NAME="Ross Note V9"; APPID=io.github.rosswriter.RossNoteV9; HOME_PAGE=https://rosswriter.github.io/ross-note/
  VER=$(sed -n 's/.*const CACHE *= *PREFIX *+ *"\([0-9][0-9.]*\)".*/\1/p' "$WEB/sw.js" | head -n 1)
  SUMMARY="Ross Note V9 as a desktop program"
  LONG=" Ross Note V9: your notes (one Markdown file each, in your RossNotes folder),
 Ross Writer projects, Word documents, PDFs and e-books, in a window of its
 own that works with no internet connection."
else
  PKG=rw-draft; NAME="RW-Draft"; APPID=io.github.rosswriter.RWDraft; HOME_PAGE=https://rosswriter.github.io/RW-Draft/
  VER=$(sed -n 's/.*CACHE *=.*-d\([0-9][0-9.]*\)".*/\1/p' "$TOP/sw.js" | head -n 1)
  SUMMARY="RossDraft in Ross Writer's look, as a desktop program"
  LONG=" RW-Draft: Ross Writer and Scrivener projects, notes and Word documents,
 in a window of its own that works with no internet connection. Folders
 and files are opened with Debian's own file dialogs."
fi
[ -n "$VER" ] || VER=$(sed -n 's/.*"version": *"\([0-9.]*\)".*/\1/p' "$WEB/manifest.webmanifest" | head -n 1)
[ -n "$VER" ] || VER=1.0.0
DV="$VER-1"
mkdir -p "$OUT"
T=$(mktemp -d)
D=$T/$PKG
mkdir -p $D/DEBIAN $D/usr/bin $D/usr/share/$PKG/app $D/usr/share/applications $D/usr/share/doc/$PKG \
         $D/usr/share/icons/hicolor/192x192/apps $D/usr/share/icons/hicolor/512x512/apps
# the web app: everything the site serves, without the repository's own bits
for f in "$WEB"/*; do
  case "$(basename "$f")" in desktop|output|tools|minipaint|ross-pdf|README.md|LICENSE*) continue ;; esac   # (ross-pdf: an app of its own)
  cp -r "$f" $D/usr/share/$PKG/app/
done
install -m 755 "$TOP/desktop/rw-draft.py" $D/usr/share/$PKG/rw-draft.py
install -m 644 "$TOP/desktop/bridge.js" $D/usr/share/$PKG/bridge.js
echo "$VER" > $D/usr/share/$PKG/VERSION
printf '#!/bin/sh\nRW_DESKTOP_NAME="%s" RW_DESKTOP_SLUG=%s RW_DESKTOP_ID=%s exec /usr/bin/python3 /usr/share/%s/rw-draft.py "$@"\n' \
  "$NAME" "$PKG" "$APPID" "$PKG" > $D/usr/bin/$PKG
chmod 755 $D/usr/bin/$PKG
sed -e "s/^Name=.*/Name=$NAME/" -e "s/^Exec=.*/Exec=$PKG/" -e "s/^Icon=.*/Icon=$PKG/" -e "s/^StartupWMClass=.*/StartupWMClass=$PKG/" \
  "$TOP/desktop/rw-draft.desktop" > $D/usr/share/applications/$PKG.desktop
chmod 644 $D/usr/share/applications/$PKG.desktop
install -m 644 "$WEB/icons/icon-192.png" $D/usr/share/icons/hicolor/192x192/apps/$PKG.png
install -m 644 "$WEB/icons/icon-512.png" $D/usr/share/icons/hicolor/512x512/apps/$PKG.png
cat > $D/usr/share/doc/$PKG/copyright <<CP
$NAME. Copyright Jacob Ross. All rights reserved.
CP
find $D -type d -exec chmod 755 {} +
find $D/usr/share -type f -exec chmod 644 {} +
chmod 755 $D/usr/share/$PKG/rw-draft.py $D/usr/bin/$PKG
cat > $D/DEBIAN/control <<CTL
Package: $PKG
Version: $DV
Architecture: all
Maintainer: Jacob Ross
Depends: python3 (>= 3.9), python3-gi, gir1.2-gtk-3.0, gir1.2-webkit2-4.1
Section: editors
Priority: optional
Installed-Size: $(du -sk $D/usr | cut -f1)
Homepage: $HOME_PAGE
Description: $SUMMARY
$LONG
CTL
cat > $D/DEBIAN/postinst <<'PI'
#!/bin/sh
set -e
command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
command -v update-desktop-database >/dev/null && update-desktop-database -q || true
PI
chmod 755 $D/DEBIAN/postinst
dpkg-deb --root-owner-group --build $D "$OUT/${PKG}_${DV}_all.deb" >/dev/null
rm -rf "$T"
echo "$OUT/${PKG}_${DV}_all.deb"
