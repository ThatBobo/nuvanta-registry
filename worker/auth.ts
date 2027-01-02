export interface AuthEnv {
  DB: D1Database;
  EMAIL: {
    send(message: { from: string; to: string; subject: string; text: string; html: string }): Promise<{ messageId: string }>;
  };
  EMAIL_FROM: string;
}
export interface AuthUser { id: string; username: string; email: string; email_verified_at: string | null; }

const SESSION_COOKIE = "__Host-nuvanta_session";
const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const PASSWORD_ITERATIONS = 310_000;
const VERIFY_LIFETIME_MS = 24 * 60 * 60 * 1000;
const RESET_LIFETIME_MS = 30 * 60 * 1000;

function hex(bytes: Uint8Array): string { return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(""); }
function fromHex(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}
function randomHex(size = 32): string { return hex(crypto.getRandomValues(new Uint8Array(size))); }
async function digest(value: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}
async function passwordDigest(password: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: PASSWORD_ITERATIONS, hash: "SHA-256" }, key, 256);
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
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}
function authJson(data: unknown, status = 200, cookie?: string): Response {
  const headers = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  if (cookie) headers.append("set-cookie", cookie);
  return new Response(JSON.stringify(data), { status, headers });
}
function validEmail(email: string): boolean { return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email); }
function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
}
async function sendActionEmail(env: AuthEnv, to: string, subject: string, heading: string, message: string, actionUrl: string, actionLabel: string): Promise<void> {
  if (!env.EMAIL || !env.EMAIL_FROM) throw new Error("Email sending is not configured.");
  const safeHeading = escapeHtml(heading), safeMessage = escapeHtml(message), safeUrl = escapeHtml(actionUrl), safeLabel = escapeHtml(actionLabel);
  await env.EMAIL.send({
    from: env.EMAIL_FROM, to, subject,
    text: `${heading}\n\n${message}\n\n${actionLabel}: ${actionUrl}\n\nIf you did not request this, ignore this email.`,
    html: `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#172033;line-height:1.6"><main style="max-width:560px;margin:32px auto;padding:28px;border:1px solid #e5e9f2;border-radius:12px"><h1>${safeHeading}</h1><p>${safeMessage}</p><p><a href="${safeUrl}" style="display:inline-block;padding:12px 18px;background:#aab7ff;color:#111a32;text-decoration:none;border-radius:7px;font-weight:bold">${safeLabel}</a></p><p style="font-size:12px;color:#68738a">If you did not request this, ignore this email.</p></main></body></html>`,
  });
}
async function issueEmailToken(request: Request, env: AuthEnv, user: { id: string; username: string; email: string }, kind: "verify_email" | "password_reset"): Promise<void> {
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
async function startSession(user: AuthUser, env: AuthEnv): Promise<Response> {
  const token = randomHex(), expiresAt = Date.now() + SESSION_LIFETIME_MS;
  await env.DB.prepare("INSERT INTO registry_sessions (token_hash, user_id, expires_at_ms) VALUES (?, ?, ?)").bind(await digest(token), user.id, expiresAt).run();
  return authJson({ ok: true, user }, 200, sessionCookie(token, SESSION_LIFETIME_MS / 1000));
}

export async function register(request: Request, env: AuthEnv): Promise<Response> {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  let body: { username?: unknown; email?: unknown; password?: unknown; ageConfirmed?: unknown; rulesAccepted?: unknown };
  try { body = await request.json() as typeof body; } catch { return authJson({ error: "Expected a JSON request body" }, 400); }
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[a-zA-Z0-9_-]{3,24}$/.test(username)) return authJson({ error: "Username must be 3–24 characters using letters, numbers, _ or -" }, 400);
  if (!validEmail(email)) return authJson({ error: "Enter a valid email address" }, 400);
  if (password.length < 12 || password.length > 128) return authJson({ error: "Password must be between 12 and 128 characters" }, 400);
  if (body.ageConfirmed !== true || body.rulesAccepted !== true) return authJson({ error: "Confirm the minimum age and registry rules to continue" }, 400);
  const id = crypto.randomUUID(), salt = crypto.getRandomValues(new Uint8Array(16));
  const passwordHash = await passwordDigest(password, salt);
  try {
    await env.DB.prepare("INSERT INTO registry_users (id, username, email, password_hash, password_salt, age_confirmed_at, account_rules_accepted_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)").bind(id, username, email, passwordHash, hex(salt)).run();
  } catch { return authJson({ error: "That username or email address is already registered" }, 409); }
  try { await issueEmailToken(request, env, { id, username, email }, "verify_email"); }
  catch {
    await env.DB.prepare("DELETE FROM registry_users WHERE id = ?").bind(id).run();
    return authJson({ error: "We could not send the verification email. Please try again later." }, 503);
  }
  return authJson({ ok: true, verificationRequired: true, message: "Check your inbox for a verification link before signing in." }, 201);
}

export async function login(request: Request, env: AuthEnv): Promise<Response> {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  let body: { username?: unknown; password?: unknown };
  try { body = await request.json() as typeof body; } catch { return authJson({ error: "Expected a JSON request body" }, 400); }
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const record = await env.DB.prepare("SELECT id, username, email, email_verified_at, password_hash, password_salt FROM registry_users WHERE username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE LIMIT 1").bind(username, username).first<{ id: string; username: string; email: string; email_verified_at: string | null; password_hash: string; password_salt: string }>();
  if (!record) return authJson({ error: "Username/email or password is incorrect" }, 401);
  const actual = await passwordDigest(password, fromHex(record.password_salt));
  if (!equalHex(actual, record.password_hash)) return authJson({ error: "Username/email or password is incorrect" }, 401);
  if (!record.email_verified_at) return authJson({ error: "Verify your email address before signing in." }, 403);
  return startSession({ id: record.id, username: record.username, email: record.email, email_verified_at: record.email_verified_at }, env);
}

export async function verifyEmail(request: Request, env: AuthEnv): Promise<Response> {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  let body: { token?: unknown };
  try { body = await request.json() as typeof body; } catch { return authJson({ error: "Expected a JSON request body" }, 400); }
  const token = typeof body.token === "string" ? body.token : "";
  if (!/^[a-f0-9]{64}$/.test(token)) return authJson({ error: "This verification link is invalid or expired." }, 400);
  const record = await env.DB.prepare("SELECT user_id FROM registry_email_tokens WHERE token_hash = ? AND kind = 'verify_email' AND expires_at_ms > ?").bind(await digest(token), Date.now()).first<{ user_id: string }>();
  if (!record) return authJson({ error: "This verification link is invalid or expired." }, 400);
  await env.DB.batch([
    env.DB.prepare("UPDATE registry_users SET email_verified_at = CURRENT_TIMESTAMP WHERE id = ?").bind(record.user_id),
    env.DB.prepare("DELETE FROM registry_email_tokens WHERE user_id = ? AND kind = 'verify_email'").bind(record.user_id),
  ]);
  return authJson({ ok: true, message: "Email verified. You can now sign in." });
}

export async function resendVerification(request: Request, env: AuthEnv): Promise<Response> {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  let body: { email?: unknown };
  try { body = await request.json() as typeof body; } catch { return authJson({ error: "Expected a JSON request body" }, 400); }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!validEmail(email)) return authJson({ error: "Enter a valid email address" }, 400);
  const user = await env.DB.prepare("SELECT id, username, email FROM registry_users WHERE email = ? COLLATE NOCASE AND email_verified_at IS NULL").bind(email).first<{ id: string; username: string; email: string }>();
  if (user) { try { await issueEmailToken(request, env, user, "verify_email"); } catch { /* Generic response prevents account discovery. */ } }
  return authJson({ ok: true, message: "If an unverified account exists for that email, a new link has been sent." });
}

export async function requestPasswordReset(request: Request, env: AuthEnv): Promise<Response> {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  let body: { email?: unknown };
  try { body = await request.json() as typeof body; } catch { return authJson({ error: "Expected a JSON request body" }, 400); }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!validEmail(email)) return authJson({ error: "Enter a valid email address" }, 400);
  const user = await env.DB.prepare("SELECT id, username, email FROM registry_users WHERE email = ? COLLATE NOCASE AND email_verified_at IS NOT NULL").bind(email).first<{ id: string; username: string; email: string }>();
  if (user) { try { await issueEmailToken(request, env, user, "password_reset"); } catch { /* Generic response prevents account discovery. */ } }
  return authJson({ ok: true, message: "If a verified account exists for that email, a password reset link has been sent." });
}

export async function resetPassword(request: Request, env: AuthEnv): Promise<Response> {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  let body: { token?: unknown; password?: unknown };
  try { body = await request.json() as typeof body; } catch { return authJson({ error: "Expected a JSON request body" }, 400); }
  const token = typeof body.token === "string" ? body.token : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[a-f0-9]{64}$/.test(token)) return authJson({ error: "This reset link is invalid or expired." }, 400);
  if (password.length < 12 || password.length > 128) return authJson({ error: "Password must be between 12 and 128 characters" }, 400);
  const record = await env.DB.prepare("SELECT user_id FROM registry_email_tokens WHERE token_hash = ? AND kind = 'password_reset' AND expires_at_ms > ?").bind(await digest(token), Date.now()).first<{ user_id: string }>();
  if (!record) return authJson({ error: "This reset link is invalid or expired." }, 400);
  const salt = crypto.getRandomValues(new Uint8Array(16)), passwordHash = await passwordDigest(password, salt);
  await env.DB.batch([
    env.DB.prepare("UPDATE registry_users SET password_hash = ?, password_salt = ? WHERE id = ?").bind(passwordHash, hex(salt), record.user_id),
    env.DB.prepare("DELETE FROM registry_email_tokens WHERE user_id = ? AND kind = 'password_reset'").bind(record.user_id),
    env.DB.prepare("DELETE FROM registry_sessions WHERE user_id = ?").bind(record.user_id),
  ]);
  return authJson({ ok: true, message: "Your password has been changed. Sign in with your new password." });
}

export async function logout(request: Request, env: AuthEnv): Promise<Response> {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  const token = cookieValue(request);
  if (token) await env.DB.prepare("DELETE FROM registry_sessions WHERE token_hash = ?").bind(await digest(token)).run();
  return authJson({ ok: true }, 200, sessionCookie("", 0));
}
export async function getSession(request: Request, env: AuthEnv): Promise<AuthUser | null> {
  const token = cookieValue(request);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const user = await env.DB.prepare("SELECT u.id, u.username, u.email, u.email_verified_at FROM registry_sessions s JOIN registry_users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at_ms > ? AND u.email_verified_at IS NOT NULL").bind(await digest(token), Date.now()).first<AuthUser>();
  return user ?? null;
}
export async function currentUser(request: Request, env: AuthEnv): Promise<Response> { return authJson({ user: await getSession(request, env) }); }

export async function createAccountToken(request: Request, env: AuthEnv): Promise<Response> {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  const user = await getSession(request, env);
  if (!user) return authJson({ error: "Sign in is required" }, 401);
  let body: { label?: unknown };
  try { body = await request.json() as typeof body; } catch { return authJson({ error: "Expected a JSON request body" }, 400); }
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
export async function listAccountTokens(request: Request, env: AuthEnv): Promise<Response> {
  const user = await getSession(request, env);
  if (!user) return authJson({ error: "Sign in is required" }, 401);
  const result = await env.DB.prepare("SELECT id, label, created_at, last_used_at, revoked_at FROM registry_tokens WHERE user_id = ? ORDER BY created_at DESC").bind(user.id).all();
  return authJson({ tokens: result.results });
}
export async function revokeAccountToken(request: Request, env: AuthEnv, id: string): Promise<Response> {
  if (!sameOrigin(request)) return authJson({ error: "Request origin was rejected" }, 403);
  const user = await getSession(request, env);
  if (!user) return authJson({ error: "Sign in is required" }, 401);
  const result = await env.DB.prepare("UPDATE registry_tokens SET revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? AND revoked_at IS NULL").bind(id, user.id).run();
  if (!result.meta.changes) return authJson({ error: "Token not found" }, 404);
  return authJson({ ok: true });
}
