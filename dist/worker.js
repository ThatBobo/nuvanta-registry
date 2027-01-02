// worker/auth.ts
var SESSION_COOKIE = "__Host-nuvanta_session";
var SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1e3;
var PASSWORD_ITERATIONS = 31e4;
var VERIFY_LIFETIME_MS = 24 * 60 * 60 * 1e3;
var RESET_LIFETIME_MS = 30 * 60 * 1e3;
function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function fromHex(value) {
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}
function randomHex(size = 32) {
  return hex(crypto.getRandomValues(new Uint8Array(size)));
}
async function digest(value) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}
async function passwordDigest(password, salt) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: PASSWORD_ITERATIONS, hash: "SHA-256" }, key, 256);
  return hex(new Uint8Array(bits));
}
function equalHex(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i += 1) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}
function cookieValue(request) {
  const cookies = request.headers.get("cookie") ?? "";
  const entry = cookies.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  return entry ? entry.slice(SESSION_COOKIE.length + 1) : null;
}
function sessionCookie(token, maxAge) {
  return `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}
function sameOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}
function authJson(data, status = 200, cookie) {
  const headers = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  if (cookie) headers.append("set-cookie", cookie);
  return new Response(JSON.stringify(data), { status, headers });
}
function validEmail(email) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
}
async function sendActionEmail(env, to, subject, heading, message, actionUrl, actionLabel) {
  if (!env.EMAIL || !env.EMAIL_FROM) throw new Error("Email sending is not configured.");
  const safeHeading = escapeHtml(heading), safeMessage = escapeHtml(message), safeUrl = escapeHtml(actionUrl), safeLabel = escapeHtml(actionLabel);
  await env.EMAIL.send({
    from: env.EMAIL_FROM,
    to,
    subject,
    text: `${heading}

${message}

${actionLabel}: ${actionUrl}

If you did not request this, ignore this email.`,
    html: `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#172033;line-height:1.6"><main style="max-width:560px;margin:32px auto;padding:28px;border:1px solid #e5e9f2;border-radius:12px"><h1>${safeHeading}</h1><p>${safeMessage}</p><p><a href="${safeUrl}" style="display:inline-block;padding:12px 18px;background:#aab7ff;color:#111a32;text-decoration:none;border-radius:7px;font-weight:bold">${safeLabel}</a></p><p style="font-size:12px;color:#68738a">If you did not request this, ignore this email.</p></main></body></html>`
  });
}
async function issueEmailToken(request, env, user, kind) {
  const token = randomHex();
  const lifetime = kind === "verify_email" ? VERIFY_LIFETIME_MS : RESET_LIFETIME_MS;
  await env.DB.prepare("DELETE FROM registry_email_tokens WHERE user_id = ? AND kind = ?").bind(user.id, kind).run();
  await env.DB.prepare("INSERT INTO registry_email_tokens (id, user_id, token_hash, kind, expires_at_ms) VALUES (?, ?, ?, ?, ?)").bind(crypto.randomUUID(), user.id, await digest(token), kind, Date.now() + lifetime).run();
  const url = new URL(request.url);
  url.pathname = "/account";
  url.search = kind === "verify_email" ? `?verify=${token}` : `?reset=${token}`;
  if (kind === "verify_email") {
    await sendActionEmail(env, user.email, "Verify your Nuvanta Registry email", "Verify your email address", `Hello ${user.username}, confirm your email address to activate your registry account.`, url.toString(), "Verify email");
  } else {
    await sendActionEmail(env, user.email, "Reset your Nuvanta Registry password", "Reset your password", `Hello ${user.username}, use this link to choose a new password. It expires in 30 minutes.`, url.toString(), "Reset password");
  }
}
async function startSession(user, env) {
  const token = randomHex(), expiresAt = Date.now() + SESSION_LIFETIME_MS;
  await env.DB.prepare("INSERT INTO registry_sessions (token_hash, user_id, expires_at_ms) VALUES (?, ?, ?)").bind(await digest(token), user.id, expiresAt).run();
  return authJson({ ok: true, user }, 200, sessionCookie(token, SESSION_LIFETIME_MS / 1e3));
}
async function register(request, env) {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  let body;
  try {
    body = await request.json();
  } catch {
    return authJson({ error: "Expected a JSON request body" }, 400);
  }
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[a-zA-Z0-9_-]{3,24}$/.test(username)) return authJson({ error: "Username must be 3\u201324 characters using letters, numbers, _ or -" }, 400);
  if (!validEmail(email)) return authJson({ error: "Enter a valid email address" }, 400);
  if (password.length < 12 || password.length > 128) return authJson({ error: "Password must be between 12 and 128 characters" }, 400);
  if (body.ageConfirmed !== true || body.rulesAccepted !== true) return authJson({ error: "Confirm the minimum age and registry rules to continue" }, 400);
  const id = crypto.randomUUID(), salt = crypto.getRandomValues(new Uint8Array(16));
  const passwordHash = await passwordDigest(password, salt);
  try {
    await env.DB.prepare("INSERT INTO registry_users (id, username, email, password_hash, password_salt, age_confirmed_at, account_rules_accepted_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)").bind(id, username, email, passwordHash, hex(salt)).run();
  } catch {
    return authJson({ error: "That username or email address is already registered" }, 409);
  }
  try {
    await issueEmailToken(request, env, { id, username, email }, "verify_email");
  } catch {
    await env.DB.prepare("DELETE FROM registry_users WHERE id = ?").bind(id).run();
    return authJson({ error: "We could not send the verification email. Please try again later." }, 503);
  }
  return authJson({ ok: true, verificationRequired: true, message: "Check your inbox for a verification link before signing in." }, 201);
}
async function login(request, env) {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  let body;
  try {
    body = await request.json();
  } catch {
    return authJson({ error: "Expected a JSON request body" }, 400);
  }
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const record = await env.DB.prepare("SELECT id, username, email, email_verified_at, password_hash, password_salt FROM registry_users WHERE username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE LIMIT 1").bind(username, username).first();
  if (!record) return authJson({ error: "Username/email or password is incorrect" }, 401);
  const actual = await passwordDigest(password, fromHex(record.password_salt));
  if (!equalHex(actual, record.password_hash)) return authJson({ error: "Username/email or password is incorrect" }, 401);
  if (!record.email_verified_at) return authJson({ error: "Verify your email address before signing in." }, 403);
  return startSession({ id: record.id, username: record.username, email: record.email, email_verified_at: record.email_verified_at }, env);
}
async function verifyEmail(request, env) {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  let body;
  try {
    body = await request.json();
  } catch {
    return authJson({ error: "Expected a JSON request body" }, 400);
  }
  const token = typeof body.token === "string" ? body.token : "";
  if (!/^[a-f0-9]{64}$/.test(token)) return authJson({ error: "This verification link is invalid or expired." }, 400);
  const record = await env.DB.prepare("SELECT user_id FROM registry_email_tokens WHERE token_hash = ? AND kind = 'verify_email' AND expires_at_ms > ?").bind(await digest(token), Date.now()).first();
  if (!record) return authJson({ error: "This verification link is invalid or expired." }, 400);
  await env.DB.batch([
    env.DB.prepare("UPDATE registry_users SET email_verified_at = CURRENT_TIMESTAMP WHERE id = ?").bind(record.user_id),
    env.DB.prepare("DELETE FROM registry_email_tokens WHERE user_id = ? AND kind = 'verify_email'").bind(record.user_id)
  ]);
  return authJson({ ok: true, message: "Email verified. You can now sign in." });
}
async function resendVerification(request, env) {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  let body;
  try {
    body = await request.json();
  } catch {
    return authJson({ error: "Expected a JSON request body" }, 400);
  }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!validEmail(email)) return authJson({ error: "Enter a valid email address" }, 400);
  const user = await env.DB.prepare("SELECT id, username, email FROM registry_users WHERE email = ? COLLATE NOCASE AND email_verified_at IS NULL").bind(email).first();
  if (user) {
    try {
      await issueEmailToken(request, env, user, "verify_email");
    } catch {
    }
  }
  return authJson({ ok: true, message: "If an unverified account exists for that email, a new link has been sent." });
}
async function requestPasswordReset(request, env) {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  let body;
  try {
    body = await request.json();
  } catch {
    return authJson({ error: "Expected a JSON request body" }, 400);
  }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!validEmail(email)) return authJson({ error: "Enter a valid email address" }, 400);
  const user = await env.DB.prepare("SELECT id, username, email FROM registry_users WHERE email = ? COLLATE NOCASE AND email_verified_at IS NOT NULL").bind(email).first();
  if (user) {
    try {
      await issueEmailToken(request, env, user, "password_reset");
    } catch {
    }
  }
  return authJson({ ok: true, message: "If a verified account exists for that email, a password reset link has been sent." });
}
async function resetPassword(request, env) {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  let body;
  try {
    body = await request.json();
  } catch {
    return authJson({ error: "Expected a JSON request body" }, 400);
  }
  const token = typeof body.token === "string" ? body.token : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[a-f0-9]{64}$/.test(token)) return authJson({ error: "This reset link is invalid or expired." }, 400);
  if (password.length < 12 || password.length > 128) return authJson({ error: "Password must be between 12 and 128 characters" }, 400);
  const record = await env.DB.prepare("SELECT user_id FROM registry_email_tokens WHERE token_hash = ? AND kind = 'password_reset' AND expires_at_ms > ?").bind(await digest(token), Date.now()).first();
  if (!record) return authJson({ error: "This reset link is invalid or expired." }, 400);
  const salt = crypto.getRandomValues(new Uint8Array(16)), passwordHash = await passwordDigest(password, salt);
  await env.DB.batch([
    env.DB.prepare("UPDATE registry_users SET password_hash = ?, password_salt = ? WHERE id = ?").bind(passwordHash, hex(salt), record.user_id),
    env.DB.prepare("DELETE FROM registry_email_tokens WHERE user_id = ? AND kind = 'password_reset'").bind(record.user_id),
    env.DB.prepare("DELETE FROM registry_sessions WHERE user_id = ?").bind(record.user_id)
  ]);
  return authJson({ ok: true, message: "Your password has been changed. Sign in with your new password." });
}
async function logout(request, env) {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  const token = cookieValue(request);
  if (token) await env.DB.prepare("DELETE FROM registry_sessions WHERE token_hash = ?").bind(await digest(token)).run();
  return authJson({ ok: true }, 200, sessionCookie("", 0));
}
async function getSession(request, env) {
  const token = cookieValue(request);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const user = await env.DB.prepare("SELECT u.id, u.username, u.email, u.email_verified_at FROM registry_sessions s JOIN registry_users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at_ms > ? AND u.email_verified_at IS NOT NULL").bind(await digest(token), Date.now()).first();
  return user ?? null;
}
async function currentUser(request, env) {
  return authJson({ user: await getSession(request, env) });
}
async function createAccountToken(request, env) {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  const user = await getSession(request, env);
  if (!user) return authJson({ error: "Sign in is required" }, 401);
  let body;
  try {
    body = await request.json();
  } catch {
    return authJson({ error: "Expected a JSON request body" }, 400);
  }
  const label = typeof body.label === "string" ? body.label.trim().slice(0, 80) : "";
  if (!label) return authJson({ error: "A token label is required" }, 400);
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const token = `nvr_pub_${btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")}`;
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO registry_tokens (id, token_hash, label, user_id) VALUES (?, ?, ?, ?)").bind(id, await digest(token), label, user.id).run();
  return authJson({ ok: true, token, id, label, warning: "Copy this token now. It will not be shown again." }, 201);
}
async function listAccountTokens(request, env) {
  const user = await getSession(request, env);
  if (!user) return authJson({ error: "Sign in is required" }, 401);
  const result = await env.DB.prepare("SELECT id, label, created_at, last_used_at, revoked_at FROM registry_tokens WHERE user_id = ? ORDER BY created_at DESC").bind(user.id).all();
  return authJson({ tokens: result.results });
}
async function revokeAccountToken(request, env, id) {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  const user = await getSession(request, env);
  if (!user) return authJson({ error: "Sign in is required" }, 401);
  const result = await env.DB.prepare("UPDATE registry_tokens SET revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? AND revoked_at IS NULL").bind(id, user.id).run();
  if (!result.meta.changes) return authJson({ error: "Token not found" }, 404);
  return authJson({ ok: true });
}

// worker/index.ts
var MAX_TARBALL_SIZE = 15e5;
var MAX_README_SIZE = 1e5;
var MAX_PACKAGE_ROW_SIZE = 175e4;
var jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, POST, PUT, OPTIONS",
  "access-control-allow-headers": "Authorization, Content-Type"
};
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: jsonHeaders });
}
function isValidName(name) {
  return name.length <= 128 && /^[a-z0-9][a-z0-9._-]*$/.test(name);
}
function isValidVersion(version) {
  return /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version);
}
function compareVersions(a, b) {
  const parse = (value) => {
    const [core, pre] = value.split("-", 2);
    return { parts: core.split("+")[0].split(".").map(Number), pre };
  };
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < 3; i += 1) {
    if (left.parts[i] !== right.parts[i]) return left.parts[i] > right.parts[i] ? 1 : -1;
  }
  if (left.pre === right.pre) return 0;
  if (left.pre === void 0) return 1;
  if (right.pre === void 0) return -1;
  return left.pre.localeCompare(right.pre);
}
async function sha256(value) {
  const digest2 = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest2), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function makeToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `nvr_pub_${btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")}`;
}
async function safeEqual(a, b) {
  const left = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(a)));
  const right = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(b)));
  let difference = 0;
  for (let i = 0; i < left.length; i += 1) difference |= left[i] ^ right[i];
  return difference === 0;
}
async function authenticatePublisher(request, env) {
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  const tokenHash = await sha256(header.slice(7));
  const token = await env.DB.prepare(
    "SELECT id, revoked_at, user_id FROM registry_tokens WHERE token_hash = ?"
  ).bind(tokenHash).first();
  if (!token || token.revoked_at) return null;
  await env.DB.prepare(
    "UPDATE registry_tokens SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?"
  ).bind(token.id).run();
  return token;
}
async function createPublisherToken(request, env) {
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!supplied || !await safeEqual(supplied, env.REGISTRY_ADMIN_TOKEN)) {
    return json({ error: "Unauthorized" }, 401);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Expected a JSON request body" }, 400);
  }
  const label = typeof body.label === "string" ? body.label.trim().slice(0, 80) : "";
  if (!label) return json({ error: "A token label is required" }, 400);
  const token = makeToken();
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO registry_tokens (id, token_hash, label) VALUES (?, ?, ?)"
  ).bind(id, await sha256(token), label).run();
  return json({
    ok: true,
    token,
    warning: "Copy this token now. It will not be shown again."
  }, 201);
}
async function publishPackage(request, env, name, version) {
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
  let form;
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
  let metadata;
  try {
    metadata = JSON.parse(metadataField);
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
    "SELECT version FROM package_versions WHERE package_name = ? AND version = ?"
  ).bind(name, version).first();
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
  const digest2 = await crypto.subtle.digest("SHA-512", tarballBytes);
  let digestBinary = "";
  for (const byte of new Uint8Array(digest2)) digestBinary += String.fromCharCode(byte);
  const integrity = `sha512-${btoa(digestBinary)}`;
  try {
    const pkg = await env.DB.prepare(
      "SELECT latest_version, owner_user_id FROM packages WHERE name = ?"
    ).bind(name).first();
    if (pkg && publisher.user_id && pkg.owner_user_id !== publisher.user_id) {
      return json({ error: "This package name is already owned by another publisher or reserved by the registry" }, 403);
    }
    const latest = !pkg || compareVersions(version, pkg.latest_version) > 0 ? version : pkg.latest_version;
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO packages (name, description, latest_version, owner_user_id) VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET description = excluded.description, latest_version = excluded.latest_version, updated_at = CURRENT_TIMESTAMP"
      ).bind(name, metadata.description.trim().slice(0, 500), latest, publisher.user_id),
      env.DB.prepare(
        "INSERT INTO package_versions (package_name, version, readme, tarball_key, integrity, size_bytes, tarball_blob) VALUES (?, ?, ?, NULL, ?, ?, ?)"
      ).bind(name, version, readme, integrity, tarball.size, tarballBytes)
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
    tarball: `/api/download/${encodeURIComponent(name)}/${encodeURIComponent(version)}`
  }, 201);
}
async function downloadPackage(env, name, version, head = false) {
  if (!isValidName(name) || !isValidVersion(version)) {
    return json({ error: "Invalid package name or version" }, 400);
  }
  const columns = head ? "size_bytes" : "size_bytes, tarball_blob";
  const record = await env.DB.prepare(
    `SELECT ${columns} FROM package_versions WHERE package_name = ? AND version = ?`
  ).bind(name, version).first();
  if (!record) return json({ error: "Package version not found" }, 404);
  if (!head && !record.tarball_blob) return json({ error: "Package file is missing from database storage" }, 404);
  const headers = new Headers(jsonHeaders);
  headers.set("content-type", "application/gzip");
  headers.set("content-disposition", `attachment; filename="${name}-${version}.tgz"`);
  headers.set("content-length", String(record.size_bytes ?? 0));
  if (head) return new Response(null, { headers });
  return new Response(Uint8Array.from(record.tarball_blob), { headers });
}
var index_default = {
  async fetch(request, env) {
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
        status: "online"
      });
      return new Response(request.method === "HEAD" ? null : body, {
        status: 200,
        headers: jsonHeaders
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
          createToken: "POST /api/tokens"
        }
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
          request.method === "HEAD"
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
      const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(Math.floor(requestedLimit), 1), 100) : 50;
      const result = search ? await env.DB.prepare(
        "SELECT name, description, latest_version, created_at, updated_at FROM packages WHERE name LIKE ? OR description LIKE ? ORDER BY name LIMIT ?"
      ).bind(`%${search}%`, `%${search}%`, limit).all() : await env.DB.prepare(
        "SELECT name, description, latest_version, created_at, updated_at FROM packages ORDER BY name LIMIT ?"
      ).bind(limit).all();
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
            decodeURIComponent(parts[1])
          );
        } catch {
          return json({ error: "Package publishing failed unexpectedly" }, 500);
        }
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        return json({ error: "Method not allowed" }, 405);
      }
      if (parts.length === 2) {
        let name;
        let version;
        try {
          name = decodeURIComponent(parts[0]);
          version = decodeURIComponent(parts[1]);
        } catch {
          return json({ error: "Invalid package path encoding" }, 400);
        }
        const result = await env.DB.prepare(
          "SELECT package_name, version, readme, integrity, size_bytes, published_at FROM package_versions WHERE package_name = ? AND version = ?"
        ).bind(name, version).first();
        if (!result) return json({ error: "Package version not found" }, 404);
        return json({
          version: result,
          dist: {
            tarball: `/api/download/${encodeURIComponent(name)}/${encodeURIComponent(version)}`,
            integrity: result.integrity
          }
        });
      }
      if (parts.length !== 1) return json({ error: "Invalid package path" }, 400);
      let packageName;
      try {
        packageName = decodeURIComponent(parts[0]);
      } catch {
        return json({ error: "Invalid package name encoding" }, 400);
      }
      if (!isValidName(packageName)) return json({ error: "Invalid package name" }, 400);
      const pkg = await env.DB.prepare(
        "SELECT name, description, latest_version, created_at, updated_at FROM packages WHERE name = ?"
      ).bind(packageName).first();
      if (!pkg) return json({ error: "Package not found", package: packageName }, 404);
      const versions = await env.DB.prepare(
        "SELECT version, readme, integrity, size_bytes, published_at FROM package_versions WHERE package_name = ? ORDER BY published_at DESC"
      ).bind(packageName).all();
      return json({ package: pkg, versions: versions.results });
    }
    return env.ASSETS.fetch(request);
  }
};
export {
  index_default as default
};
