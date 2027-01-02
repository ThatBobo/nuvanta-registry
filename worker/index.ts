import { createAccountToken, currentUser, listAccountTokens, login, logout, register, resendVerification, requestPasswordReset, resetPassword, revokeAccountToken, verifyEmail } from "./auth";

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  REGISTRY_ADMIN_TOKEN: string;
  EMAIL: { send(message: { from: string; to: string; subject: string; text: string; html: string }): Promise<{ messageId: string }> };
  EMAIL_FROM: string;
}

interface PackageRecord {
  name: string;
  description: string;
  latest_version: string;
  created_at: string;
  updated_at: string;
}

interface VersionRecord {
  package_name: string;
  version: string;
  readme: string | null;
  tarball_key: string | null;
  tarball_blob?: number[] | null;
  integrity: string | null;
  size_bytes: number | null;
  published_at: string;
}

interface TokenRecord {
  id: string;
  revoked_at: string | null;
  user_id: string | null;
}

const MAX_TARBALL_SIZE = 1_500_000;
const MAX_README_SIZE = 100_000;
const MAX_PACKAGE_ROW_SIZE = 1_750_000;
const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, POST, PUT, OPTIONS",
  "access-control-allow-headers": "Authorization, Content-Type",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: jsonHeaders });
}

function isValidName(name: string): boolean {
  return name.length <= 128 && /^[a-z0-9][a-z0-9._-]*$/.test(name);
}

function isValidVersion(version: string): boolean {
  return /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version);
}

function compareVersions(a: string, b: string): number {
  const parse = (value: string) => {
    const [core, pre] = value.split("-", 2);
    return { parts: core.split("+")[0].split(".").map(Number), pre };
  };
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < 3; i += 1) {
    if (left.parts[i] !== right.parts[i]) return left.parts[i] > right.parts[i] ? 1 : -1;
  }
  if (left.pre === right.pre) return 0;
  if (left.pre === undefined) return 1;
  if (right.pre === undefined) return -1;
  return left.pre.localeCompare(right.pre);
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function makeToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `nvr_pub_${btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")}`;
}

async function safeEqual(a: string, b: string): Promise<boolean> {
  const left = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(a)));
  const right = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(b)));
  let difference = 0;
  for (let i = 0; i < left.length; i += 1) difference |= left[i] ^ right[i];
  return difference === 0;
}

async function authenticatePublisher(request: Request, env: Env): Promise<TokenRecord | null> {
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  const tokenHash = await sha256(header.slice(7));
  const token = await env.DB.prepare(
    "SELECT id, revoked_at, user_id FROM registry_tokens WHERE token_hash = ?",
  ).bind(tokenHash).first<TokenRecord>();

  if (!token || token.revoked_at) return null;

  await env.DB.prepare(
    "UPDATE registry_tokens SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?",
  ).bind(token.id).run();

  return token;
}

async function createPublisherToken(request: Request, env: Env): Promise<Response> {
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!supplied || !(await safeEqual(supplied, env.REGISTRY_ADMIN_TOKEN))) {
    return json({ error: "Unauthorized" }, 401);
  }

  let body: { label?: unknown };
  try {
    body = await request.json() as { label?: unknown };
  } catch {
    return json({ error: "Expected a JSON request body" }, 400);
  }

  const label = typeof body.label === "string" ? body.label.trim().slice(0, 80) : "";
  if (!label) return json({ error: "A token label is required" }, 400);

  const token = makeToken();
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO registry_tokens (id, token_hash, label) VALUES (?, ?, ?)",
  ).bind(id, await sha256(token), label).run();

  return json({
    ok: true,
    token,
    warning: "Copy this token now. It will not be shown again.",
  }, 201);
}

async function publishPackage(request: Request, env: Env, name: string, version: string): Promise<Response> {
  const publisher = await authenticatePublisher(request, env);
  if (!publisher) {
    return json({ error: "A valid publisher token is required" }, 401);
  }

  if (!isValidName(name) || !isValidVersion(version)) {
    return json({ error: "Invalid package name or semantic version" }, 400);
  }

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (declaredLength > MAX_TARBALL_SIZE + MAX_README_SIZE + 64 * 1024) {
    return json({ error: "Package upload exceeds the 1.5 MB limit" }, 413);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "Expected multipart/form-data with metadata and tarball fields" }, 400);
  }

  const metadataField = form.get("metadata");
  const tarball = form.get("tarball");
  if (typeof metadataField !== "string" || !(tarball instanceof File)) {
    return json({ error: "Both metadata and tarball fields are required" }, 400);
  }

  let metadata: { name?: unknown; version?: unknown; description?: unknown };
  try {
    metadata = JSON.parse(metadataField) as typeof metadata;
  } catch {
    return json({ error: "Package metadata must be valid JSON" }, 400);
  }

  if (metadata.name !== name || metadata.version !== version) {
    return json({ error: "The URL package name/version must match package metadata" }, 400);
  }
  if (typeof metadata.description !== "string" || !metadata.description.trim()) {
    return json({ error: "Package description is required" }, 400);
  }
  if (!tarball.name.endsWith(".tgz") || tarball.size === 0) {
    return json({ error: "The tarball must be a non-empty .tgz file" }, 400);
  }
  if (tarball.size > MAX_TARBALL_SIZE) {
    return json({ error: "Package upload exceeds the 1.5 MB limit" }, 413);
  }

  const existing = await env.DB.prepare(
    "SELECT version FROM package_versions WHERE package_name = ? AND version = ?",
  ).bind(name, version).first<{ version: string }>();
  if (existing) return json({ error: "This package version has already been published" }, 409);

  const readmeField = form.get("readme");
  const readme = typeof readmeField === "string" ? readmeField : null;
  const readmeSize = readme === null ? 0 : new TextEncoder().encode(readme).byteLength;
  if (readmeSize > MAX_README_SIZE) {
    return json({ error: "README exceeds the 100 KB limit" }, 413);
  }
  if (tarball.size + readmeSize > MAX_PACKAGE_ROW_SIZE) {
    return json({ error: "Package contents exceed the 1.75 MB database row limit" }, 413);
  }
  const tarballBytes = await tarball.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-512", tarballBytes);
  let digestBinary = "";
  for (const byte of new Uint8Array(digest)) digestBinary += String.fromCharCode(byte);
  const integrity = `sha512-${btoa(digestBinary)}`;
  try {
    const pkg = await env.DB.prepare(
      "SELECT latest_version, owner_user_id FROM packages WHERE name = ?",
    ).bind(name).first<{ latest_version: string; owner_user_id: string | null }>();

    if (pkg && publisher.user_id && pkg.owner_user_id !== publisher.user_id) {
      return json({ error: "This package name is already owned by another publisher or reserved by the registry" }, 403);
    }

    const latest = !pkg || compareVersions(version, pkg.latest_version) > 0
      ? version
      : pkg.latest_version;

    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO packages (name, description, latest_version, owner_user_id) VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET description = excluded.description, latest_version = excluded.latest_version, updated_at = CURRENT_TIMESTAMP",
      ).bind(name, metadata.description.trim().slice(0, 500), latest, publisher.user_id),
      env.DB.prepare(
        "INSERT INTO package_versions (package_name, version, readme, tarball_key, integrity, size_bytes, tarball_blob) VALUES (?, ?, ?, NULL, ?, ?, ?)",
      ).bind(name, version, readme, integrity, tarball.size, tarballBytes),
    ]);
  } catch {
    return json({ error: "Package metadata could not be saved. The upload was rolled back." }, 500);
  }

  return json({
    ok: true,
    package: name,
    version,
    integrity,
    size: tarball.size,
    tarball: `/api/download/${encodeURIComponent(name)}/${encodeURIComponent(version)}`,
  }, 201);
}

async function downloadPackage(env: Env, name: string, version: string, head = false): Promise<Response> {
  if (!isValidName(name) || !isValidVersion(version)) {
    return json({ error: "Invalid package name or version" }, 400);
  }

  const columns = head ? "size_bytes" : "size_bytes, tarball_blob";
  const record = await env.DB.prepare(
    `SELECT ${columns} FROM package_versions WHERE package_name = ? AND version = ?`,
  ).bind(name, version).first<{ size_bytes: number | null; tarball_blob?: number[] | null }>();

  if (!record) return json({ error: "Package version not found" }, 404);
  if (!head && !record.tarball_blob) return json({ error: "Package file is missing from database storage" }, 404);

  const headers = new Headers(jsonHeaders);
  headers.set("content-type", "application/gzip");
  headers.set("content-disposition", `attachment; filename="${name}-${version}.tgz"`);
  headers.set("content-length", String(record.size_bytes ?? 0));

  if (head) return new Response(null, { headers });
  return new Response(Uint8Array.from(record.tarball_blob!), { headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname.startsWith("/api/") && request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: jsonHeaders });
    }

    if (pathname === "/-/ping") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return json({ error: "Method not allowed" }, 405);
      }
      const body = JSON.stringify({
        ok: true,
        name: "Nuvanta Registry",
        service: "registry-api",
        status: "online",
      });
      return new Response(request.method === "HEAD" ? null : body, {
        status: 200,
        headers: jsonHeaders,
      });
    }

    if (pathname === "/api" || pathname === "/api/") {
      return json({
        name: "Nuvanta Registry API",
        version: "1",
        endpoints: {
          health: "GET /-/ping",
          packages: "GET /api/packages",
          package: "GET /api/packages/:name",
          publish: "POST /api/packages/:name/:version (1.5 MB max)",
          download: "GET /api/download/:name/:version",
          createToken: "POST /api/tokens",
        },
      });
    }

    if (pathname === "/api/auth/register") {
      if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
      return register(request, env);
    }

    if (pathname === "/api/auth/login") {
      if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
      return login(request, env);
    }

    if (pathname === "/api/auth/verify-email") {
      if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
      return verifyEmail(request, env);
    }

    if (pathname === "/api/auth/resend-verification") {
      if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
      return resendVerification(request, env);
    }

    if (pathname === "/api/auth/forgot-password") {
      if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
      return requestPasswordReset(request, env);
    }

    if (pathname === "/api/auth/reset-password") {
      if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
      return resetPassword(request, env);
    }

    if (pathname === "/api/auth/logout") {
      if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
      return logout(request, env);
    }

    if (pathname === "/api/auth/me") {
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
      return currentUser(request, env);
    }

    if (pathname === "/api/account/tokens") {
      if (request.method === "GET") return listAccountTokens(request, env);
      if (request.method === "POST") return createAccountToken(request, env);
      return json({ error: "Method not allowed" }, 405);
    }

    if (pathname.startsWith("/api/account/tokens/")) {
      if (request.method !== "DELETE") return json({ error: "Method not allowed" }, 405);
      const tokenId = pathname.slice("/api/account/tokens/".length);
      if (!/^[0-9a-f-]{36}$/i.test(tokenId)) return json({ error: "Invalid token ID" }, 400);
      return revokeAccountToken(request, env, tokenId);
    }

    if (pathname === "/api/tokens") {
      if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
      return createPublisherToken(request, env);
    }

    if (pathname.startsWith("/api/download/")) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return json({ error: "Method not allowed" }, 405);
      }
      const parts = pathname.slice("/api/download/".length).split("/");
      if (parts.length !== 2) return json({ error: "Invalid download path" }, 400);
      try {
        return await downloadPackage(
          env,
          decodeURIComponent(parts[0]),
          decodeURIComponent(parts[1]),
          request.method === "HEAD",
        );
      } catch {
        return json({ error: "Unable to retrieve package" }, 500);
      }
    }

    if (pathname === "/api/packages" || pathname === "/api/packages/") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return json({ error: "Method not allowed" }, 405);
      }
      const search = url.searchParams.get("q")?.trim() ?? "";
      const requestedLimit = Number(url.searchParams.get("limit") ?? "50");
      const limit = Number.isFinite(requestedLimit)
        ? Math.min(Math.max(Math.floor(requestedLimit), 1), 100)
        : 50;

      const result = search
        ? await env.DB.prepare(
            "SELECT name, description, latest_version, created_at, updated_at FROM packages WHERE name LIKE ? OR description LIKE ? ORDER BY name LIMIT ?",
          ).bind(`%${search}%`, `%${search}%`, limit).all<PackageRecord>()
        : await env.DB.prepare(
            "SELECT name, description, latest_version, created_at, updated_at FROM packages ORDER BY name LIMIT ?",
          ).bind(limit).all<PackageRecord>();

      return json({ packages: result.results, count: result.results.length, limit });
    }

    if (pathname.startsWith("/api/packages/")) {
      const parts = pathname.slice("/api/packages/".length).split("/");

      if (parts.length === 2 && request.method === "POST") {
        try {
          return await publishPackage(
            request,
            env,
            decodeURIComponent(parts[0]),
            decodeURIComponent(parts[1]),
          );
        } catch {
          return json({ error: "Package publishing failed unexpectedly" }, 500);
        }
      }

      if (request.method !== "GET" && request.method !== "HEAD") {
        return json({ error: "Method not allowed" }, 405);
      }

      if (parts.length === 2) {
        let name: string;
        let version: string;
        try {
          name = decodeURIComponent(parts[0]);
          version = decodeURIComponent(parts[1]);
        } catch {
          return json({ error: "Invalid package path encoding" }, 400);
        }
        const result = await env.DB.prepare(
          "SELECT package_name, version, readme, integrity, size_bytes, published_at FROM package_versions WHERE package_name = ? AND version = ?",
        ).bind(name, version).first<VersionRecord>();
        if (!result) return json({ error: "Package version not found" }, 404);
        return json({
          version: result,
          dist: {
            tarball: `/api/download/${encodeURIComponent(name)}/${encodeURIComponent(version)}`,
            integrity: result.integrity,
          },
        });
      }

      if (parts.length !== 1) return json({ error: "Invalid package path" }, 400);
      let packageName: string;
      try {
        packageName = decodeURIComponent(parts[0]);
      } catch {
        return json({ error: "Invalid package name encoding" }, 400);
      }
      if (!isValidName(packageName)) return json({ error: "Invalid package name" }, 400);

      const pkg = await env.DB.prepare(
        "SELECT name, description, latest_version, created_at, updated_at FROM packages WHERE name = ?",
      ).bind(packageName).first<PackageRecord>();
      if (!pkg) return json({ error: "Package not found", package: packageName }, 404);

      const versions = await env.DB.prepare(
        "SELECT version, readme, integrity, size_bytes, published_at FROM package_versions WHERE package_name = ? ORDER BY published_at DESC",
      ).bind(packageName).all<VersionRecord>();

      return json({ package: pkg, versions: versions.results });
    }

    return env.ASSETS.fetch(request);
  },
};
