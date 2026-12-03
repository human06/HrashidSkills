# Open slides with live reload

Use live reload by default when asked to open, show or preview slides. Only use
`file://` when the user explicitly wants the offline file. This is a development
preview: saved changes reload the browser, not in-place module replacement.

1. Reuse an existing project dev server if it already serves this deck with live
   reload. Otherwise use the bundled server (Node.js 22+; no npm install, copied
   server or package.json needed):
   ```bash
   node <skill-dir>/scripts/serve.mjs <path/to/deck.html>
   ```
   Paths with spaces must be quoted. The optional second argument is a port
   (default `5173`; `0` chooses an available port). If the port is occupied, do
   not open an unverified server: reuse it only after confirming it serves this
   deck, or retry with another port.
2. Start it with the host's persistent background-process facility, retain its
   process handle/PID, and keep it alive after handing the URL to the user.
   If persistent background execution requires permission, request it; do not
   claim the preview is available if the host cannot keep it running.
3. Wait for `Preview: http://127.0.0.1:<port>/<file>`, verify that URL responds
   successfully, then open it with the host's browser-opening facility. Use the
   printed URL (the filename is URL-encoded); preserve any requested query/hash.
4. Edit normally, following [EDIT.md](EDIT.md). The server watches the deck's
   directory recursively, debounces saves and reloads connected pages when HTML,
   CSS, JS or other local assets change. Dot-paths and `node_modules` are neither
   served nor used as reload triggers; recursive watching still covers the tree,
   so choose a focused presentation directory rather than a home directory.
5. **Rebuild editable sources.** This server serves files; it does not run the
   builder. After editing a source HTML, JSON config or shared skill assets,
   rerun the appropriate build/design/comparison command to update the served
   output. Save/build first, then the browser reloads it. Current decks retain
   their frame and step through the existing URL hash.

The server binds only to `127.0.0.1` and serves only the selected HTML's directory
(including local images/fonts), without directory listings or escaping symlinks.
Live-reload code is injected into HTTP responses only; files on disk and offline
exports stay untouched. Do not expose this development server to the network.
Stop it via the retained process handle (or `Ctrl-C` in a foreground terminal)
when the user asks or the preview is no longer needed, not immediately after opening.
