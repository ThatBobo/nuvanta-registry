export interface Env {
  ASSETS: Fetcher;
}

const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/-/ping") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response(
          JSON.stringify({ error: "Method not allowed" }),
          { status: 405, headers: { ...jsonHeaders, allow: "GET, HEAD" } },
        );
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

    return env.ASSETS.fetch(request);
  },
};
