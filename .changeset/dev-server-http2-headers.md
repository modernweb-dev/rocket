---
'@rocket/js': patch
---

Fix HTTP 500 errors when serving Pages over HTTPS with `http2: true` in `adjustDevServerConfig`. Rocket now skips HTTP/2 pseudo-headers when creating the web Request.
