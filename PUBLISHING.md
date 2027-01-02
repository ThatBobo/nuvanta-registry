# Publishing to the Nuvanta Registry

The registry accepts package tarballs created with `npm pack`. Developers can create an account at `/account`, generate a publisher token, and publish package versions they own. Administrator tokens remain available for registry maintenance.

## Registry endpoints

- `POST /api/auth/register` — create a username/password account.
- `POST /api/auth/login` — sign in and receive a secure session cookie.
- `POST /api/auth/logout` — end the current session.
- `GET /api/auth/me` — get the current account.
- `GET /api/account/tokens` — list your publisher tokens.
- `POST /api/account/tokens` — create a publisher token (signed-in account required).
- `DELETE /api/account/tokens/:id` — revoke one of your tokens.
- `POST /api/tokens` — create an administrator publisher token (admin secret required).
- `POST /api/packages/:name/:version` — publish a `.tgz` package (publisher token required).
- `GET /api/packages` — list published packages.
- `GET /api/packages/:name` — package metadata and versions.
- `GET /api/packages/:name/:version` — version metadata.
- `GET /api/download/:name/:version` — download a package tarball.

## Create a publisher token

Sign in at `/account` and create a publishing token. The token begins with `nvr_pub_`. Copy it when it is displayed: the registry stores only its SHA-256 hash and will not show the token again. You can revoke tokens from your account page.

For administrator-only tokens, set the Worker secret `REGISTRY_ADMIN_TOKEN` through the Cloudflare Dashboard and use the legacy `POST /api/tokens` endpoint. Never put the admin secret in source control.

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

The maximum tarball size is 1.5 MB. A package version can only be published once. A user-created token can publish only new package names or versions belonging to that account. Existing unowned registry entries are reserved for administrator maintenance. Downloads are public.

## Storage

Package metadata and compressed `.tgz` files are stored in Cloudflare D1. Tarballs are stored as binary BLOB data, not Base64, to avoid Base64 size overhead. D1 limits an individual row to 2,000,000 bytes, so the registry uses conservative limits below that maximum. This is a small-package prototype; larger packages will need object storage later.


## Age and younger users

The planned audience minimum is 10+. Self-service account registration is currently limited to people aged 13 or older. Users aged 10–12 must not be enabled until a verified parent/guardian approval process is implemented and reviewed for the regions where the registry is offered. The age checkbox in the account form is a declaration, not age verification.


## Email verification and password recovery

New accounts require an email address. Registration sends a verification link that expires after 24 hours; unverified accounts cannot sign in or publish. The account page supports resending the verification link. Password reset links expire after 30 minutes, are single-use, and revoke existing sessions after the password changes.

The Worker uses a Cloudflare Email Service `send_email` binding named `EMAIL` and a plain-text Worker variable named `EMAIL_FROM`. The sender must be an address on a domain onboarded to Cloudflare Email Service. Configure the sender domain and binding before enabling public registration. On the Workers Free plan, outbound email is limited to verified destination addresses; production delivery to arbitrary account addresses requires the applicable paid plan. See [Cloudflare Email Service setup](https://developers.cloudflare.com/email-service/get-started/send-emails/) and [send bindings](https://developers.cloudflare.com/email-service/configuration/send-bindings/).

The current Cloudflare account has no DNS zones or onboarded sending domain, so outbound verification and recovery email cannot be delivered yet. The Worker returns a clear service-unavailable response rather than creating an unverified account when email sending is not configured.
