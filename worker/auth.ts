export interface AuthEnv {
  DB: D1Database;
}

export interface AuthUser {
  id: string;
  username: string;
}

const SESSION_COOKIE = "__Host-nuvanta_session";
const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const PASSWORD_ITERATIONS = 310_000;

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function fromHex(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function randomHex(size = 32): string {
  return hex(crypto.getRandomValues(new Uint8Array(size)));
}

async function digest(value: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}

async function passwordDigest(password: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PASSWORD_ITERATIONS, hash: "SHA-256" },
    key,
    256,
  );
  return hex(new Uint8Array(bits));
}

function equalHex(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i += 1) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

function cookieValue(request: Request): string | null {
  const cookies = request.headers.get("cookie") ?? "";
  const entry = cookies.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  return entry ? entry.slice(SESSION_COOKIE.length + 1) : null;
}

function sessionCookie(token: string, maxAge: number): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function authJson(data: unknown, status = 200, cookie?: string): Response {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  if (cookie) headers.append("set-cookie", cookie);
  return new Response(JSON.stringify(data), { status, headers });
}

export async function getSession(request: Request, env: AuthEnv): Promise<AuthUser | null> {
  const token = cookieValue(request);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const user = await env.DB.prepare(
    "SELECT u.id, u.username FROM registry_sessions s JOIN registry_users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at_ms > ?",
  ).bind(await digest(token), Date.now()).first<AuthUser>();
  return user ?? null;
}

async function startSession(user: AuthUser, env: AuthEnv): Promise<Response> {
  const token = randomHex();
  const expiresAt = Date.now() + SESSION_LIFETIME_MS;
  await env.DB.prepare(
    "INSERT INTO registry_sessions (token_hash, user_id, expires_at_ms) VALUES (?, ?, ?)",
  ).bind(await digest(token), user.id, expiresAt).run();
  return authJson({ ok: true, user }, 200, sessionCookie(token, SESSION_LIFETIME_MS / 1000));
}

export async function register(request: Request, env: AuthEnv): Promise<Response> {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  let body: { username?: unknown; password?: unknown; ageConfirmed?: unknown; guardianApproved?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return authJson({ error: "Expected a JSON request body" }, 400);
  }

  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[a-zA-Z0-9_-]{3,24}$/.test(username)) {
    return authJson({ error: "Username must be 3–24 characters using letters, numbers, _ or -" }, 400);
  }
  if (password.length < 12 || password.length > 128) {
    return authJson({ error: "Password must be between 12 and 128 characters" }, 400);
  }
  if (body.ageConfirmed !== true || body.guardianApproved !== true) {
    return authJson({ error: "Confirm the minimum age and parent/guardian permission statement to continue" }, 400);
  }

  const id = crypto.randomUUID();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const passwordHash = await passwordDigest(password, salt);
  try {
    await env.DB.prepare(
      "INSERT INTO registry_users (id, username, password_hash, password_salt, age_confirmed_at, guardian_approval_attested_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
    ).bind(id, username, passwordHash, hex(salt)).run();
  } catch {
    return authJson({ error: "That username is already in use" }, 409);
  }
  return startSession({ id, username }, env);
}

export async function login(request: Request, env: AuthEnv): Promise<Response> {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  let body: { username?: unknown; password?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return authJson({ error: "Expected a JSON request body" }, 400);
  }
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const record = await env.DB.prepare(
    "SELECT id, username, password_hash, password_salt FROM registry_users WHERE username = ? COLLATE NOCASE",
  ).bind(username).first<{ id: string; username: string; password_hash: string; password_salt: string }>();
  if (!record) return authJson({ error: "Username or password is incorrect" }, 401);

  const actual = await passwordDigest(password, fromHex(record.password_salt));
  if (!equalHex(actual, record.password_hash)) {
    return authJson({ error: "Username or password is incorrect" }, 401);
  }
  return startSession({ id: record.id, username: record.username }, env);
}

export async function logout(request: Request, env: AuthEnv): Promise<Response> {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  const token = cookieValue(request);
  if (token) {
    await env.DB.prepare("DELETE FROM registry_sessions WHERE token_hash = ?").bind(await digest(token)).run();
  }
  return authJson({ ok: true }, 200, sessionCookie("", 0));
}

export async function currentUser(request: Request, env: AuthEnv): Promise<Response> {
  const user = await getSession(request, env);
  return authJson({ user });
}

export async function createAccountToken(request: Request, env: AuthEnv): Promise<Response> {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  const user = await getSession(request, env);
  if (!user) return authJson({ error: "Sign in is required" }, 401);

  let body: { label?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return authJson({ error: "Expected a JSON request body" }, 400);
  }
  const label = typeof body.label === "string" ? body.label.trim().slice(0, 80) : "";
  if (!label) return authJson({ error: "A token label is required" }, 400);

  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const token = `nvr_pub_${btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")}`;
  const tokenHash = await digest(token);
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO registry_tokens (id, token_hash, label, user_id) VALUES (?, ?, ?, ?)",
  ).bind(id, tokenHash, label, user.id).run();
  return authJson({ ok: true, token, id, label, warning: "Copy this token now. It will not be shown again." }, 201);
}

export async function listAccountTokens(request: Request, env: AuthEnv): Promise<Response> {
  const user = await getSession(request, env);
  if (!user) return authJson({ error: "Sign in is required" }, 401);
  const result = await env.DB.prepare(
    "SELECT id, label, created_at, last_used_at, revoked_at FROM registry_tokens WHERE user_id = ? ORDER BY created_at DESC",
  ).bind(user.id).all();
  return authJson({ tokens: result.results });
}

export async function revokeAccountToken(request: Request, env: AuthEnv, id: string): Promise<Response> {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  const user = await getSession(request, env);
  if (!user) return authJson({ error: "Sign in is required" }, 401);
  const result = await env.DB.prepare(
    "UPDATE registry_tokens SET revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
  ).bind(id, user.id).run();
  if (!result.meta.changes) return authJson({ error: "Token not found" }, 404);
  return authJson({ ok: true });
}
