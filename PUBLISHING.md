# Publishing to the Nuvanta Registry

The registry accepts package tarballs created with `npm pack`. Publishing is restricted to publisher tokens.

## Registry endpoints

- `POST /api/tokens` — create a publisher token (admin secret required).
- `POST /api/packages/:name/:version` — publish a `.tgz` package (publisher token required).
- `GET /api/packages` — list published packages.
- `GET /api/packages/:name` — package metadata and versions.
- `GET /api/packages/:name/:version` — version metadata.
- `GET /api/download/:name/:version` — download a package tarball.

## Create a publisher token

Set the Worker secret `REGISTRY_ADMIN_TOKEN` through the Cloudflare Dashboard. Do not put it in source control or share it publicly.

Send an authenticated JSON request to `POST /api/tokens`:

```json
{ "label": "Nuvanta release publisher" }
```

The response contains a token beginning with `nvr_pub_`. Save it securely: the registry stores only its SHA-256 hash and will not show the token again.

## Publish a package

Create a tarball with `npm pack`, then send a multipart/form-data request to:

```
POST /api/packages/<package-name>/<version>
Authorization: Bearer <publisher-token>
```

Multipart fields:
- `metadata`: JSON containing `name`, `version`, and `description`.
- `tarball`: the generated `.tgz` file.
- `readme`: optional README text (maximum 100 KB).

The maximum tarball size is 1.5 MB. A package version can only be published once. Downloads are public.

## Storage

Package metadata and compressed `.tgz` files are stored in Cloudflare D1. Tarballs are stored as binary BLOB data, not Base64, to avoid Base64 size overhead. D1 limits an individual row to 2,000,000 bytes, so the registry uses conservative limits below that maximum. This is a small-package prototype; larger packages will need object storage later.
