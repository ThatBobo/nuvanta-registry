export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
}

interface PackageRecord {
  name: string;
  description: string;
  latest_version: string;
  created_at: string;
  updated_at: string;
}

interface VersionRecord {
  version: string;
  readme: string | null;
  published_at: string;
}

const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, OPTIONS",
  "access-control-allow-headers": "Content-Type",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: jsonHeaders,
  });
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

      return new Response(
        request.method === "HEAD"
          ? null
          : JSON.stringify({
              ok: true,
              name: "Nuvanta Registry",
              service: "registry-api",
              status: "online",
            }),
        { status: 200, headers: jsonHeaders },
      );
    }

    if (pathname === "/api" || pathname === "/api/") {
      return json({
        name: "Nuvanta Registry API",
        version: "1",
        endpoints: {
          health: "GET /-/ping",
          packages: "GET /api/packages",
          package: "GET /api/packages/:name",
        },
      });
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
          )
            .bind(`%${search}%`, `%${search}%`, limit)
            .all<PackageRecord>()
        : await env.DB.prepare(
            "SELECT name, description, latest_version, created_at, updated_at FROM packages ORDER BY name LIMIT ?",
          )
            .bind(limit)
            .all<PackageRecord>();

      return json({
        packages: result.results,
        count: result.results.length,
        limit,
      });
    }

    if (pathname.startsWith("/api/packages/")) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return json({ error: "Method not allowed" }, 405);
      }

      let packageName: string;
      try {
        packageName = decodeURIComponent(pathname.slice("/api/packages/".length));
      } catch {
        return json({ error: "Invalid package name encoding" }, 400);
      }

      if (!packageName || packageName.includes("/")) {
        return json({ error: "Invalid package name" }, 400);
      }

      const pkg = await env.DB.prepare(
        "SELECT name, description, latest_version, created_at, updated_at FROM packages WHERE name = ?",
      )
        .bind(packageName)
        .first<PackageRecord>();

      if (!pkg) {
        return json({ error: "Package not found", package: packageName }, 404);
      }

      const versions = await env.DB.prepare(
        "SELECT version, readme, published_at FROM package_versions WHERE package_name = ? ORDER BY published_at DESC",
      )
        .bind(packageName)
        .all<VersionRecord>();

      return json({ package: pkg, versions: versions.results });
    }

    return env.ASSETS.fetch(request);
  },
};
