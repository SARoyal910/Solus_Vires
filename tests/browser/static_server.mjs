// A tiny static server for html/ when Docker (scripts/preview.sh) isn't
// available: pages only, no API. Directory URLs serve index.html and a bare
// directory path redirects to the slash form, like nginx does.
//   node tests/browser/static_server.mjs            # http://127.0.0.1:8111
//   PORT=8130 node tests/browser/static_server.mjs
// Then: PREVIEW_URL=http://127.0.0.1:8111 node tests/browser/children.mjs
import http from "node:http";
import { createReadStream, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../html/", import.meta.url));
const PORT = Number(process.env.PORT || 8111);
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json" };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  let pathname = decodeURIComponent(url.pathname);
  if (pathname.startsWith("/api/")) { res.writeHead(401, { "content-type": "application/json" }); res.end('{"detail":"no api in the static server"}'); return; }
  let file = normalize(join(ROOT, pathname));
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  try {
    let st = statSync(file);
    if (st.isDirectory()) {
      if (!pathname.endsWith("/")) { res.writeHead(301, { location: pathname + "/" + url.search }); res.end(); return; }
      file = join(file, "index.html");
      st = statSync(file);
    }
    res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream", "content-length": st.size, "cache-control": "no-cache" });
    createReadStream(file).pipe(res);
  } catch (e) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  }
});
server.listen(PORT, "127.0.0.1", () => console.log(`static html/ at http://127.0.0.1:${PORT} (no API)`));
