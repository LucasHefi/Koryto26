# Apache static subpath smoke harness

This check is a **local static-site harness** for the later Apache deployment gate. It
starts Python's standard-library HTTP server on `127.0.0.1`, exposes the selected
`dist` under a configurable mount path, and probes the requests a browser would make.
It does not configure Apache, change `.htaccess`, contact a remote host, or publish an
artifact.

## Exact command

From the repository root (`/home/jolanda/Projekty/Koryto26`):

```bash
python3 tools/apache-smoke/smoke.py \
  --dist apps/game/dist \
  --subpath /game \
  --hash-route '#/play'
```

The command checks:

1. `GET /game/` returns the exact bytes of `apps/game/dist/index.html`;
2. `GET /game/#/play` returns the same index without requiring a history-router
   rewrite (the fragment is client-side; the server receives `/game/`);
3. local browser asset references in `index.html` are subpath-safe and do not use
   root-relative paths such as `/assets/app.js`;
4. every accepted relative local asset is requested below `/game/` and must return
   HTTP 200.

The subpath and route are configurable, for example:

```bash
python3 tools/apache-smoke/smoke.py \
  --dist /absolute/path/to/dist \
  --subpath /koryto \
  --hash-route '#/dashboard'
```

## Exit/status contract

| Exit | Status | Meaning |
|---:|---|---|
| `0` | `PASS` | The selected dist exists and all local checks/probes passed. |
| `1` | `FAIL` | The dist was present, but an asset assumption, HTTP probe, index response, or local server check failed. |
| `2` | `OPEN` | Required evidence is unavailable, currently including a missing `--dist` directory or missing `index.html`; this is not success. |

The harness prints each check and its status. `OPEN` is deliberately distinct from
`PASS`; a missing build must not be reported as a fabricated deployment success.

## Current local evidence

Current local evidence: `apps/game/dist` exists and contains `index.html` plus the
built assets. After the current `apps/game` build, the command above exits **`0`
(`PASS`)**. The generated `index.html` uses subpath-safe relative references:

```html
<script type="module" crossorigin src="./assets/index-BbDZWYZW.js"></script>
<link rel="stylesheet" crossorigin href="./assets/index-BEt_hn-S.css">
```

The local server passes the index, hash-route, relative-asset, and asset HTTP probes
under `/game`. The harness does not edit the generated dist or source build
configuration.

To demonstrate the missing-dist boundary without claiming success:

```bash
python3 tools/apache-smoke/smoke.py \
  --dist /tmp/koryto26-missing-dist \
  --subpath /game \
  --hash-route '#/play'
printf 'exit=%s\n' "$?"
```

This is expected to print `status=OPEN exit=2`.

## Apache evidence boundary

This harness proves only a local static contract against the selected directory:

- the dist is readable;
- the index is served under a subpath by the harness;
- the hash URL does not need a server-side history fallback;
- relative asset references resolve below that subpath; and
- the referenced local assets respond with HTTP 200 in this local server.

It does **not** prove any of the following:

- Apache is installed, enabled, or configured for the target virtual host;
- the remote document root, alias, `Alias`/`RewriteRule`, permissions, MIME types,
  compression, caching, TLS, or redirects are correct;
- an external DNS name or HTTPS deployment is reachable;
- the uploaded files match this local dist or a particular source revision;
- browser JavaScript execution, React startup, service-worker behavior, PWA
  installability, mobile layout, or deep-link UX; or
- production acceptance, rollback, monitoring, signing, or publication.

A real Apache gate requires a separately authorized deployment or a local Apache
instance configured to the intended document root, followed by external/browser
checks and artifact/source provenance. No external deployment was attempted here.
