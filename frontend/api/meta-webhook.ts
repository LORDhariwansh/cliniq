import { createHmac, timingSafeEqual } from "node:crypto";

const MAX_WEBHOOK_BYTES = 262_144; // 256 KB

function safeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

function verifyMetaSignature(rawBody: Buffer, sigHeader: string | null, secret: string): boolean {
  if (!sigHeader || !secret || !sigHeader.startsWith("sha256=")) return false;
  const provided = sigHeader.slice(7).trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(provided)) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  return safeEqual(expected, provided);
}

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token") || "";
    const challenge = url.searchParams.get("hub.challenge") || "";
    const expectedVerify = (process.env.META_VERIFY_TOKEN || "").trim();

    if (mode !== "subscribe" || !token || !challenge) {
      return new Response("Bad Request", { status: 400 });
    }
    if (!expectedVerify || !safeEqual(token, expectedVerify)) {
      return new Response("Forbidden", { status: 403 });
    }
    return new Response(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[api/meta-webhook] GET error:", err instanceof Error ? err.message : "unknown");
    return new Response("Error", { status: 500 });
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const appSecret = (process.env.META_APP_SECRET || "").trim();
    if (!appSecret) {
      console.error("[api/meta-webhook] Rejected webhook because META_APP_SECRET is not set");
      return Response.json({ error: "Central Meta App Secret is not configured" }, { status: 503 });
    }

    const contentLength = Number(request.headers.get("content-length") || "0");
    if (contentLength > MAX_WEBHOOK_BYTES) {
      return Response.json({ error: "Payload too large" }, { status: 413 });
    }

    const rawBytes = Buffer.from(await request.arrayBuffer());
    if (rawBytes.byteLength === 0 || rawBytes.byteLength > MAX_WEBHOOK_BYTES) {
      return Response.json({ error: "Invalid payload size" }, { status: rawBytes.byteLength === 0 ? 400 : 413 });
    }

    const sig = request.headers.get("x-hub-signature-256");
    if (!verifyMetaSignature(rawBytes, sig, appSecret)) {
      console.warn("[api/meta-webhook] Invalid X-Hub-Signature-256 rejected");
      return Response.json({ error: "Invalid webhook signature" }, { status: 401 });
    }

    let payload: any;
    try {
      payload = JSON.parse(rawBytes.toString("utf8"));
    } catch {
      return Response.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const centralUrl = (
      process.env.CENTRAL_REGISTRY_SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      ""
    ).trim().replace(/\/+$/, "");
    const centralServiceKey = (process.env.CENTRAL_REGISTRY_SERVICE_KEY || "").trim();
    const routerSecret = (process.env.CLINIQ_ROUTER_SECRET || "").trim();

    const firstChange = payload?.entry?.[0]?.changes?.[0]?.value;
    const phoneNumberId = String(firstChange?.metadata?.phone_number_id || "").trim();

    let targetWebhookUrl = (process.env.CENTRAL_PILOT_WEBHOOK_URL || "").trim();
    if (centralUrl && centralServiceKey && phoneNumberId) {
      const routeResp = await fetch(
        `${centralUrl}/rest/v1/saas_webhook_routing?whatsapp_phone_number_id=eq.${encodeURIComponent(phoneNumberId)}&is_active=eq.true&is_deleted=eq.false&select=id,target_webhook_url&limit=1`,
        {
          headers: {
            apikey: centralServiceKey,
            Authorization: `Bearer ${centralServiceKey}`,
          },
        },
      );
      if (routeResp.ok) {
        const rows = await routeResp.json().catch(() => []);
        if (Array.isArray(rows) && rows[0]?.target_webhook_url) {
          targetWebhookUrl = String(rows[0].target_webhook_url);
        }
      }
    }

    if (!targetWebhookUrl || !targetWebhookUrl.startsWith("https://")) {
      // Acknowledge cleanly to avoid Meta retry storms when clinic integration is disconnected
      console.warn("[api/meta-webhook] Unmapped phone_number_id skipped");
      return Response.json({ ok: true, routed: false, reason: "NO_ACTIVE_CLINIC_ROUTE" }, { status: 200 });
    }

    const fwdHeaders: Record<string, string> = { "Content-Type": "application/json" };
    if (routerSecret) {
      fwdHeaders["x-cliniq-router-secret"] = routerSecret;
    } else if (sig) {
      fwdHeaders["x-hub-signature-256"] = sig;
    }

    const fwdResp = await fetch(targetWebhookUrl, {
      method: "POST",
      headers: fwdHeaders,
      body: rawBytes,
    });

    return Response.json(
      { ok: fwdResp.ok, routed: true, downstream_status: fwdResp.status },
      { status: fwdResp.ok ? 200 : 502 },
    );
  } catch (err) {
    console.error("[api/meta-webhook] POST error:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Webhook router internal failure" }, { status: 500 });
  }
}
