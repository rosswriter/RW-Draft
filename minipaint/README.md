# miniPaint (RW-Draft's copy)

miniPaint 5.0.1, the photo and image editor by Vilius L. (https://github.com/viliusle/miniPaint, MIT licence: see
MIT-LICENSE.txt), kept here so it installs from this site and **works with no connection**: `sw.js` keeps a copy on
the device the first time it's opened (the AI tools' large parts are kept the first time each is used), and
`manifest.webmanifest` lets Chrome add it to the home screen. Otherwise it's miniPaint as released (`dist/` without
its debugging maps).

Open: https://rosswriter.github.io/RW-Draft/minipaint/ — then ⋮ ▸ Add to home screen.

A newer miniPaint: replace `index.html` (keep its two added lines: the manifest link and the service worker),
`dist/` and `images/`, then change `CACHE` in `sw.js` so devices fetch it.
