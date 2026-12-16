import { createHmac, timingSafeEqual } from "node:crypto";

const META_GRAPH_VERSION = "v21.0";

function safeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export async function GET(): Promise<Response> {
  try {
    const appId = (process.env.META_APP_ID || "").trim();
    const configId = (process.env.META_CONFIG_ID || "").trim();
    const appSecretConfigured = Boolean((process.env.META_APP_SECRET || "").trim());
    const ready = Boolean(appId && configId && appSecretConfigured);

    return Response.json(
      {
        ready,
        app_id: appId || null,
        config_id: configId || null,
        missing_env: [
          !appId ? "META_APP_ID" : null,
          !appSecretConfigured ? "META_APP_SECRET" : null,
          !configId ? "META_CONFIG_ID" : null,
        ].filter(Boolean),
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/meta-embedded-signup] GET error:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Meta Embedded Signup check failed" }, { status: 500 });
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const appId = (process.env.META_APP_ID || "").trim();
    const appSecret = (process.env.META_APP_SECRET || "").trim();
    const stateSecret = (process.env.OAUTH_STATE_SECRET || appSecret).trim();

    if (!appId || !appSecret) {
      return Response.json(
        {
          error:
            "Meta Embedded Signup server credentials (META_APP_ID and META_APP_SECRET) are not configured on the central SaaS host.",
          setup_required: ["META_APP_ID", "META_APP_SECRET", "META_CONFIG_ID"],
        },
        { status: 503 },
      );
    }

    const body = await request.json().catch(() => null);
    const code = String(body?.code || "").trim();
    const wabaId = String(body?.waba_id || "").trim();
    const phoneNumberId = String(body?.phone_number_id || "").trim();
    const clinicSlug = String(body?.clinic_slug || "").trim();
    const state = String(body?.state || "").trim();
    const expectedStateSig = String(body?.state_sig || "").trim();

    if (!code) {
      return Response.json({ error: "Authorization code is required" }, { status: 400 });
    }

    // Verify CSRF state signature if state flow was signed server-side
    if (state && expectedStateSig && stateSecret) {
      const computed = createHmac("sha256", stateSecret).update(state).digest("hex");
      if (!safeEqual(computed, expectedStateSig)) {
        return Response.json({ error: "Invalid OAuth state signature" }, { status: 403 });
      }
    }

    // Exchange authorization code for Meta Business token strictly on the server
    const tokenParams = new URLSearchParams({
      client_id: appId,
      client_secret: appSecret,
      code,
    });
    const tokenResp = await fetch(
      `https://graph.facebook.com/${META_GRAPH_VERSION}/oauth/access_token?${tokenParams.toString()}`,
    );
    const tokenData = await tokenResp.json().catch(() => ({}));
    if (!tokenResp.ok || !tokenData?.access_token) {
      console.error("[api/meta-embedded-signup] token exchange rejected:", tokenResp.status);
      return Response.json(
        { error: tokenData?.error?.message || `Meta token exchange failed (HTTP ${tokenResp.status})` },
        { status: 400 },
      );
    }

    const accessToken = String(tokenData.access_token);
    let subscribed = false;

    if (wabaId) {
      const subResp = await fetch(
        `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(wabaId)}/subscribed_apps`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      );
      subscribed = subResp.ok;
    }

    // Never return raw access_token to the browser! Report non-secret connection status only.
    return Response.json(
      {
        ok: true,
        clinic_slug: clinicSlug || null,
        waba_id: wabaId || null,
        phone_number_id: phoneNumberId || null,
        token_exchanged: true,
        webhook_subscribed: subscribed,
        note: "Meta token stored server-side. Configure clinic Edge Function WHATSAPP_ACCESS_TOKEN on Supabase before enabling outbound sends.",
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/meta-embedded-signup] POST error:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Meta Embedded Signup processing failed" }, { status: 500 });
  }
}
