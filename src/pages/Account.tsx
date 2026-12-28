import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import NavBar from "../components/NavBar";
import Footer from "../components/Footer";

type User = { id: string; username: string };
type Token = { id: string; label: string; created_at: string; last_used_at: string | null; revoked_at: string | null };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (!(init?.body instanceof FormData) && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const response = await fetch(path, { ...init, credentials: "same-origin", headers });
  const data = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? "The request could not be completed");
  return data;
}

function Account() {
  const [user, setUser] = useState<User | null>(null);
  const [mode, setMode] = useState<"login" | "register">("register");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [guardianApproved, setGuardianApproved] = useState(false);
  const [tokens, setTokens] = useState<Token[]>([]);
  const [newToken, setNewToken] = useState("");
  const [tokenLabel, setTokenLabel] = useState("My publishing token");
  const [packageName, setPackageName] = useState("");
  const [version, setVersion] = useState("1.0.0");
  const [description, setDescription] = useState("");
  const [readme, setReadme] = useState("");
  const [tarball, setTarball] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function loadTokens() {
    const data = await api<{ tokens: Token[] }>("/api/account/tokens");
    setTokens(data.tokens);
  }

  useEffect(() => {
    api<{ user: User | null }>("/api/auth/me")
      .then(async (data) => {
        setUser(data.user);
        if (data.user) {
          try { await loadTokens(); } catch { /* The account screen will show the API error when needed. */ }
        }
      })
      .catch(() => setMessage("The registry account service is currently unavailable."));
  }, []);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const path = mode === "register" ? "/api/auth/register" : "/api/auth/login";
      const data = await api<{ user: User }>(path, {
        method: "POST",
        body: JSON.stringify({ username, password, ageConfirmed, guardianApproved }),
      });
      setUser(data.user);
      setPassword("");
      setMessage(mode === "register" ? "Your account has been created." : "You are signed in.");
      await loadTokens();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      await api("/api/auth/logout", { method: "POST", body: "{}" });
      setUser(null);
      setTokens([]);
      setNewToken("");
      setMessage("You have signed out.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not sign out.");
    } finally {
      setBusy(false);
    }
  }

  async function createToken(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const data = await api<{ token: string }>("/api/account/tokens", {
        method: "POST",
        body: JSON.stringify({ label: tokenLabel }),
      });
      setNewToken(data.token);
      await loadTokens();
      setMessage("Publishing token created. Copy it now; it will not be shown again.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not create a token.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeToken(id: string) {
    setBusy(true);
    try {
      await api(`/api/account/tokens/${id}`, { method: "DELETE" });
      await loadTokens();
      setMessage("Publishing token revoked.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not revoke that token.");
    } finally {
      setBusy(false);
    }
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newToken) {
      setMessage("Create a publishing token first. The token is used to authorize package uploads.");
      return;
    }
    if (!tarball) {
      setMessage("Choose the .tgz file created by npm pack.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const form = new FormData();
      form.append("metadata", JSON.stringify({ name: packageName, version, description }));
      form.append("tarball", tarball);
      if (readme) form.append("readme", readme);
      const response = await fetch(`/api/packages/${encodeURIComponent(packageName)}/${encodeURIComponent(version)}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${newToken}` },
        body: form,
      });
      const result = await response.json() as { ok?: boolean; error?: string; package?: string; version?: string };
      if (!response.ok) throw new Error(result.error ?? "Package publishing failed.");
      setMessage(`Published ${result.package}@${result.version} successfully.`);
      setTarball(null);
      setPackageName("");
      setDescription("");
      setReadme("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Package publishing failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="site-shell">
      <NavBar />
      <main className="account-page">
        <span className="section-kicker">NUVANTA REGISTRY</span>
        <h1 className="account-title">{user ? "Your account." : "Your developer account."}</h1>
        <p className="detail-copy">
          {user ? `Signed in as ${user.username}. Manage publishing access and upload packages.` : "Create an account to publish and manage your Nuvanta packages."}
        </p>
        {message && <p className="account-message" role="status">{message}</p>}

        {!user ? (
          <section className="account-panel">
            <div className="account-tabs">
              <button className={mode === "register" ? "selected" : ""} type="button" onClick={() => setMode("register")}>Create account</button>
              <button className={mode === "login" ? "selected" : ""} type="button" onClick={() => setMode("login")}>Sign in</button>
            </div>
            <form className="account-form" onSubmit={submitAuth}>
              <label>Username
                <input autoComplete="username" minLength={3} maxLength={24} required value={username} onChange={(event) => setUsername(event.target.value)} placeholder="your-username" />
              </label>
              <label>Password
                <input autoComplete={mode === "register" ? "new-password" : "current-password"} type="password" minLength={mode === "register" ? 12 : 1} maxLength={128} required value={password} onChange={(event) => setPassword(event.target.value)} placeholder={mode === "register" ? "At least 12 characters" : "Your password"} />
              </label>
              {mode === "register" && (
                <div className="age-confirmations">
                  <label className="check-label">
                    <input type="checkbox" checked={ageConfirmed} onChange={(event) => setAgeConfirmed(event.target.checked)} />
                    I confirm that I am at least 10 years old.
                  </label>
                  <label className="check-label">
                    <input type="checkbox" checked={guardianApproved} onChange={(event) => setGuardianApproved(event.target.checked)} />
                    If I am under 13, my parent or guardian has approved my use of this service.
                  </label>
                  <p className="detail-note">This is an age and permission declaration, not independent age or parental-consent verification. The registry must add a verified parent/guardian approval process before opening registration to younger users.</p>
                </div>
              )}
              <button className="primary-button account-submit" disabled={busy || (mode === "register" && (!ageConfirmed || !guardianApproved))}>
                {busy ? "Please wait…" : mode === "register" ? "Create account" : "Sign in"} <span>→</span>
              </button>
            </form>
          </section>
        ) : (
          <>
            <div className="account-actions">
              <span className="account-user">@{user.username}</span>
              <button className="quiet-button" type="button" onClick={signOut} disabled={busy}>Sign out</button>
            </div>

            <section className="account-panel">
              <span className="section-kicker">PUBLISHING ACCESS</span>
              <h2>Create a publishing token</h2>
              <p className="section-copy">Tokens authorize package uploads from this page or your publishing tools. Keep them private.</p>
              <form className="token-form" onSubmit={createToken}>
                <label>Token label
                  <input value={tokenLabel} maxLength={80} required onChange={(event) => setTokenLabel(event.target.value)} />
                </label>
                <button className="primary-button" disabled={busy}>Create token <span>→</span></button>
              </form>
              {newToken && (
                <div className="token-reveal">
                  <strong>Your new token — copy it now</strong>
                  <code>{newToken}</code>
                  <button className="quiet-button" type="button" onClick={() => navigator.clipboard.writeText(newToken)}>Copy token</button>
                </div>
              )}
              {tokens.length > 0 && (
                <div className="token-list">
                  <h3>Your tokens</h3>
                  {tokens.map((token) => (
                    <div className="token-row" key={token.id}>
                      <span><strong>{token.label}</strong><small>{token.revoked_at ? "Revoked" : token.last_used_at ? "Used" : "Not used yet"}</small></span>
                      {!token.revoked_at && <button className="quiet-button danger-button" type="button" onClick={() => revokeToken(token.id)} disabled={busy}>Revoke</button>}
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="account-panel publish-panel">
              <span className="section-kicker">NEW RELEASE</span>
              <h2>Publish a package</h2>
              <p className="section-copy">Create a .tgz archive in your package project with <code>npm pack</code>, then upload it here. Maximum archive size: 1.5 MB.</p>
              <form className="account-form" onSubmit={publish}>
                <div className="publish-fields">
                  <label>Package name
                    <input required pattern="[a-z0-9][a-z0-9._-]*" maxLength={128} value={packageName} onChange={(event) => setPackageName(event.target.value)} placeholder="my-nuvanta-package" />
                  </label>
                  <label>Version
                    <input required pattern="(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?" value={version} onChange={(event) => setVersion(event.target.value)} />
                  </label>
                </div>
                <label>Description
                  <input required maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What does this package do?" />
                </label>
                <label>Package archive (.tgz)
                  <input required type="file" accept=".tgz,application/gzip" onChange={(event) => setTarball(event.target.files?.[0] ?? null)} />
                </label>
                <label>README (optional)
                  <textarea rows={5} maxLength={100000} value={readme} onChange={(event) => setReadme(event.target.value)} placeholder="Package documentation…" />
                </label>
                <button className="primary-button account-submit" disabled={busy || !newToken}>Publish package <span>→</span></button>
                {!newToken && <span className="detail-note">Create a publishing token above before uploading a package.</span>}
              </form>
            </section>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}

export default Account;
