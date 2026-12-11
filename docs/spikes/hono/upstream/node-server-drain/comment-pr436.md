I checked this branch against the reproduction in #435. I wrote the `src/listener.ts` change of this PR onto the built 2.1.11 (`dist/index.mjs`) and ran the same clients as in the issue:

| | 2.1.11 | this PR |
| --- | --- | --- |
| `bodyLimit()`, 13 MB with `Content-Length` | no | yes |
| `bodyLimit()`, 13 MB chunked | no | yes |
| 401 (sync and async handler), 4 MB at 2 MB/s | no | yes |
| 401 (sync and async handler), 13 MB | yes | yes |
| a handler that reads the whole body, 13 MB | yes | yes |
| the next request on the same keep-alive connection after the 413 | no on Windows | yes |

The same on Windows 11 (three runs) and Linux (WSL2, Ubuntu 24.04), Node 22.19.0. In Chromium on Windows, `fetch()` gets the 413 and the 401, and the server receives each POST once.

I also ran an app of mine that uploads receipts with `<input type="file">` and `XMLHttpRequest` (a 4 MB upload at 2 MB/s whose token expires, a 13 MB upload over the limit) on this build without its own workaround (a middleware that reads the rest of the body before it answers): all its upload checks passed.
