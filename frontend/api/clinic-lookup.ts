function isAllowedSupabaseUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return (
      parsed.protocol === "https:" &&
      /^[a-z0-9-]+\.supabase\.co$/i.test(parsed.hostname)
    );
  } catch {
    return false;
  }
}

function isServiceRoleKeyLike(key: string): boolean {
  const trimmed = key.trim();
  if (!trimmed || trimmed.startsWith("sb_secret_")) return true;
  const parts = trimmed.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      if (payload?.role === "service_role") return true;
    } catch {
      // ignore non-JWT publishable tokens (sb_publishable_...)
    }
  }
  return false;
}

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const code = (url.searchParams.get("code") || "").trim();
    if (!code || code.length < 2 || code.length > 80 || !/^[a-z0-9-]+$/i.test(code)) {
      return Response.json({ error: "Valid clinic code or slug is required (alphanumeric & hyphens)" }, { status: 400 });
    }

    const centralUrl = (
      process.env.CENTRAL_REGISTRY_SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.SUPABASE_URL ||
      ""
    ).trim().replace(/\/+$/, "");
    const centralKey = (
      process.env.CENTRAL_REGISTRY_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
      process.env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      ""
    ).trim();

    if (!centralUrl || !centralKey) {
      return Response.json(
        { error: "Central clinic registry connection variables are not configured." },
        { status: 503 },
      );
    }

    const rpcResp = await fetch(`${centralUrl}/rest/v1/rpc/resolve_clinic_workspace`, {
      method: "POST",
      headers: {
        apikey: centralKey,
        Authorization: `Bearer ${centralKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_slug: code }),
    });

    if (!rpcResp.ok) {
      console.error("[api/clinic-lookup] registry RPC HTTP", rpcResp.status);
      return Response.json({ error: "Unable to query central clinic registry" }, { status: 502 });
    }

    const row = await rpcResp.json();
    if (!row || !row.supabase_project_url || !row.supabase_publishable_key) {
      return Response.json({ error: `Clinic workspace '${code}' not found or suspended.` }, { status: 404 });
    }

    return Response.json(
      {
        clinic_code: row.clinic_code,
        clinic_name: row.clinic_name,
        clinic_slug: row.clinic_slug,
        clinic_status: row.clinic_status,
        onboarding_status: row.onboarding_status,
        supabase_project_ref: row.supabase_project_ref,
        supabase_project_url: row.supabase_project_url,
        supabase_publishable_key: row.supabase_publishable_key,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/clinic-lookup] GET error:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Clinic lookup error" }, { status: 500 });
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await request.json().catch(() => null);
    const projectUrl = String(body?.supabase_project_url || "").trim().replace(/\/+$/, "");
    const pubKey = String(body?.supabase_publishable_key || "").trim();

    if (!isAllowedSupabaseUrl(projectUrl)) {
      return Response.json(
        { error: "Supabase Project URL must be a valid https://<project-ref>.supabase.co URL" },
        { status: 400 },
      );
    }
    if (pubKey.length < 20 || isServiceRoleKeyLike(pubKey)) {
      return Response.json(
        { error: "Rejected key: provide a valid Supabase Publishable / Anon key only (never a service_role secret)." },
        { status: 400 },
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const authResp = await fetch(`${projectUrl}/auth/v1/health`, {
      headers: { apikey: pubKey },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    if (!authResp.ok) {
      return Response.json(
        {
          connected: false,
          status: "NEEDS_ATTENTION",
          message: `Target Supabase Auth endpoint returned HTTP ${authResp.status}`,
        },
        { status: 200 },
      );
    }

    // Check whether CLINIQ schema RPC resolve/clinics route exists without exposing PHI
    const restResp = await fetch(`${projectUrl}/rest/v1/`, {
      headers: { apikey: pubKey },
    });

    return Response.json(
      {
        connected: true,
        status: restResp.ok ? "CONNECTED" : "NEEDS_ATTENTION",
        project_ref: new URL(projectUrl).hostname.split(".")[0],
        auth_healthy: true,
        rest_healthy: restResp.ok,
        checked_at: new Date().toISOString(),
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/clinic-lookup] POST error:", err instanceof Error ? err.message : "unknown");
    return Response.json(
      { connected: false, status: "ERROR", message: "Unable to connect to provided Supabase URL" },
      { status: 200 },
    );
  }
}
