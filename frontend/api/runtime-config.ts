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

function isPublishableKeySafe(key: string): boolean {
  const trimmed = key.trim();
  if (trimmed.length < 20) return false;
  if (trimmed.startsWith("sb_secret_")) return false;
  const parts = trimmed.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      if (payload?.role === "service_role") return false;
    } catch {
      return true;
    }
  }
  return true;
}

function pickFirstValidUrl(): { value: string; source: string | null } {
  const candidates: Array<[string, string | undefined]> = [
    ["VITE_SUPABASE_URL", process.env.VITE_SUPABASE_URL],
    ["VITE_PUBLIC_SUPABASE_URL", process.env.VITE_PUBLIC_SUPABASE_URL],
    ["NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL],
    ["SUPABASE_URL", process.env.SUPABASE_URL],
    ["CENTRAL_REGISTRY_SUPABASE_URL", process.env.CENTRAL_REGISTRY_SUPABASE_URL],
  ];
  for (const [name, raw] of candidates) {
    const clean = (raw || "").trim().replace(/\/+$/, "");
    if (clean && isAllowedSupabaseUrl(clean)) {
      return { value: clean, source: name };
    }
  }
  return { value: "", source: null };
}

function pickFirstPublishableKey(): { value: string; source: string | null } {
  const candidates: Array<[string, string | undefined]> = [
    ["VITE_SUPABASE_ANON_KEY", process.env.VITE_SUPABASE_ANON_KEY],
    ["VITE_SUPABASE_PUBLISHABLE_KEY", process.env.VITE_SUPABASE_PUBLISHABLE_KEY],
    ["VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY", process.env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY],
    ["NEXT_PUBLIC_SUPABASE_ANON_KEY", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY],
    ["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY],
    ["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY", process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY],
    ["SUPABASE_ANON_KEY", process.env.SUPABASE_ANON_KEY],
    ["SUPABASE_PUBLISHABLE_KEY", process.env.SUPABASE_PUBLISHABLE_KEY],
    ["SUPABASE_PUBLISHABLE_DEFAULT_KEY", process.env.SUPABASE_PUBLISHABLE_DEFAULT_KEY],
    ["CENTRAL_REGISTRY_ANON_KEY", process.env.CENTRAL_REGISTRY_ANON_KEY],
  ];
  for (const [name, raw] of candidates) {
    const clean = (raw || "").trim();
    if (clean && isPublishableKeySafe(clean)) {
      return { value: clean, source: name };
    }
  }
  return { value: "", source: null };
}

export async function GET(): Promise<Response> {
  try {
    const urlPick = pickFirstValidUrl();
    const keyPick = pickFirstPublishableKey();

    if (!urlPick.value || !keyPick.value) {
      return Response.json(
        {
          configured: false,
          url_configured: Boolean(urlPick.value),
          key_configured: Boolean(keyPick.value),
          expected_variables: [
            "VITE_SUPABASE_URL",
            "VITE_SUPABASE_ANON_KEY (or VITE_SUPABASE_PUBLISHABLE_KEY)",
          ],
        },
        {
          status: 200,
          headers: {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        },
      );
    }

    return Response.json(
      {
        configured: true,
        supabaseUrl: urlPick.value,
        supabasePublishableKey: keyPick.value,
        urlSource: urlPick.source,
        keySource: keyPick.source,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  } catch (err) {
    console.error("[api/runtime-config] GET error:", err instanceof Error ? err.message : "unknown");
    return Response.json({ configured: false, error: "Runtime configuration error" }, { status: 500 });
  }
}
