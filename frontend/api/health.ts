export async function GET(): Promise<Response> {
  try {
    const centralUrl = (
      process.env.CENTRAL_REGISTRY_SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.SUPABASE_URL ||
      ""
    ).trim();
    const centralAnon = (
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
    const metaAppId = (process.env.META_APP_ID || "").trim();
    const metaSecretConfigured = Boolean((process.env.META_APP_SECRET || "").trim());
    const metaConfigId = (process.env.META_CONFIG_ID || "").trim();
    const metaVerifyConfigured = Boolean((process.env.META_VERIFY_TOKEN || "").trim());

    return Response.json(
      {
        status: "ok",
        service: "cliniq-control-plane",
        architecture: "multi-clinic-byos",
        central_registry_configured: Boolean(centralUrl && centralAnon),
        meta_embedded_signup_ready: Boolean(metaAppId && metaSecretConfigured && metaConfigId),
        central_webhook_router_ready: Boolean(metaSecretConfigured && metaVerifyConfigured),
        timestamp: new Date().toISOString(),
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
    console.error("[api/health] error:", err instanceof Error ? err.message : "unknown");
    return Response.json({ status: "error", message: "Health check failed" }, { status: 500 });
  }
}
