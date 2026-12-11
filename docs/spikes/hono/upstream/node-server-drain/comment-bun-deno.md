For comparison, I handed the same Hono app to `Bun.serve()` (Bun 1.4.5) and `Deno.serve()` (Deno 2.9.6) directly, and ran the same checks with the same clients (Windows 11). A cell says whether the client sent the whole body and then read the response:

| | 2.1.11 | 2.1.11 with 2 + 3 | Bun 1.4.5 | Deno 2.9.6 |
| --- | --- | --- | --- | --- |
| `bodyLimit()`, 13 MB with `Content-Length` | no | yes | yes | yes |
| `bodyLimit()`, 13 MB chunked | no | yes | yes | no (reset) |
| 401 (sync and async handler), 4 MB at 2 MB/s | no | yes | yes | yes |
| 401 (sync and async handler), 13 MB | yes | yes | yes | yes |
| a handler that reads the whole body, 13 MB | yes | yes | yes | yes |

Each of three runs gave the same table. In Chromium on Windows, both Bun and Deno return the 413 and the 401 to `fetch()`, and the server receives each POST once.

So the lost responses are particular to `@hono/node-server`. Deno differs only where `bodyLimit()` has read part of a chunked body and left the rest; browser uploads send a `Content-Length`, so they do not hit that case.
