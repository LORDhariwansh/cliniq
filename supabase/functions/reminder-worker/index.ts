import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { processSingleAiJob, sweepPendingAiJobs } from "../_shared/whatsapp/jobProcessor.ts";
import { executePendingAutomationJobs } from "../_shared/automation/executor.ts";
import {
  authenticateStaffCaller,
  createServiceClient,
  getClinicVaultSecrets,
  getCorsHeaders,
  jsonResponse,
  normalizeE164,
  redactPhone,
  timingSafeEqualStr,
  toMetaRecipientDigits,
} from "../_shared/security.ts";

const META_GRAPH_VERSION = "v21.0";

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: getCorsHeaders(req) });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, req);
  }

  const svc = createServiceClient();

  // Accept either valid CRON secret header OR authenticated clinic staff JWT
  const cronSecret = (Deno.env.get("REMINDER_CRON_SECRET") ?? Deno.env.get("CLINIQ_INTERNAL_SECRET") ?? "").trim();
  const providedCronSecret = req.headers.get("x-cliniq-cron-secret") ?? "";
  const isCronCall = Boolean(
    cronSecret && providedCronSecret && timingSafeEqualStr(providedCronSecret, cronSecret),
  );

  let scopedClinicId: string | null = null;
  if (!isCronCall) {
    const auth = await authenticateStaffCaller(req, svc, ["ADMIN", "DOCTOR", "RECEPTIONIST"]);
    if (auth instanceof Response) return auth;
    scopedClinicId = auth.clinicId;
  }

  // Enqueue due 24h / 2h / follow-up reminders idempotently inside Postgres
  let reqBody: Record<string, any> = {};
  if (req.method === "POST") {
    try {
      reqBody = await req.json();
    } catch {
      reqBody = {};
    }
  }

  if (reqBody?.action === "process_ai_job" && reqBody?.job_id) {
    const jobId = String(reqBody.job_id);
    if (scopedClinicId) {
      const { data: owned } = await svc
        .from("whatsapp_ai_jobs")
        .select("clinic_id")
        .eq("id", jobId)
        .maybeSingle();
      if (!owned || String(owned.clinic_id) !== scopedClinicId) {
        return jsonResponse({ error: "Cross-clinic AI job execution denied" }, 403, req);
      }
    }
    const jobRes = await processSingleAiJob(svc, jobId);
    return jsonResponse(jobRes, 200, req);
  }

  const appBaseUrl =
    String(reqBody?.app_base_url || req.headers.get("origin") || Deno.env.get("APP_PUBLIC_URL") || "https://cliniq-ai.vercel.app").trim();
  const priorityAutomationJobId = reqBody?.automation_job_id ? String(reqBody.automation_job_id).trim() : null;

  if (reqBody?.action === "process_automation_job" && priorityAutomationJobId) {
    const fastSummary = await executePendingAutomationJobs(
      svc,
      scopedClinicId,
      appBaseUrl,
      priorityAutomationJobId,
      true,
    );
    return jsonResponse(
      {
        ok: true,
        automation_jobs: fastSummary,
      },
      200,
      req,
    );
  }

  const aiSweep = await sweepPendingAiJobs(svc, scopedClinicId, 15);

  const { data: sweepRes, error: sweepErr } = await svc.rpc("run_scheduled_automation_sweeps");
  if (sweepErr) {
    console.warn("[reminder-worker] run_scheduled_automation_sweeps fallback:", sweepErr.message);
  }
  const { data: enqueued, error: enqErr } = sweepErr
    ? await svc.rpc("enqueue_due_reminders")
    : { data: sweepRes, error: null };
  if (enqErr) {
    console.warn("[reminder-worker] enqueue_due_reminders warning:", enqErr.message);
  }

  const automationSummary = await executePendingAutomationJobs(
    svc,
    scopedClinicId,
    appBaseUrl,
    priorityAutomationJobId,
  );

  const nowIso = new Date().toISOString();
  let query = svc
    .from("notification_jobs")
    .select("*")
    .in("status", ["PENDING", "FAILED"])
    .or(`scheduled_for.is.null,scheduled_for.lte.${nowIso}`)
    .order("created_at", { ascending: true })
    .limit(40);

  if (scopedClinicId) {
    query = query.eq("clinic_id", scopedClinicId);
  }

  const { data: candidateJobs, error: jobsErr } = await query;
  if (jobsErr) {
    return jsonResponse({ error: jobsErr.message }, 500, req);
  }

  let sentCount = 0;
  let skippedOptOut = 0;
  let failedCount = 0;
  let permanentlyFailed = 0;

  for (const job of candidateJobs ?? []) {
    if (Number(job.retry_count ?? 0) >= Number(job.max_retries ?? 3)) {
      continue;
    }

    // Optimistic lock claim so concurrent cron runs cannot double-send
    const { data: claimed } = await svc
      .from("notification_jobs")
      .update({ status: "PROCESSING", updated_at: new Date().toISOString() })
      .eq("id", job.id)
      .in("status", ["PENDING", "FAILED"])
      .select("id")
      .maybeSingle();

    if (!claimed) continue; // Another worker already claimed it

    const recipientE164 = normalizeE164(job.recipient_phone);
    if (!recipientE164) {
      await svc
        .from("notification_jobs")
        .update({
          status: "INVALID_RECIPIENT",
          last_error: "Invalid E.164 recipient phone format",
          retry_count: Number(job.max_retries ?? 3),
        })
        .eq("id", job.id);
      permanentlyFailed++;
      continue;
    }

    // Respect patient & WhatsApp contact opt-out consent
    const { data: waContact } = await svc
      .from("whatsapp_contacts")
      .select("consent_status")
      .eq("clinic_id", job.clinic_id)
      .eq("phone_number", recipientE164)
      .maybeSingle();

    let optedOut = waContact?.consent_status === "OPTED_OUT";
    if (!optedOut && job.patient_id) {
      const { data: patConsent } = await svc
        .from("patient_communication_consents")
        .select("whatsapp_opt_in")
        .eq("clinic_id", job.clinic_id)
        .eq("patient_id", job.patient_id)
        .eq("is_deleted", false)
        .maybeSingle();
      if (patConsent && patConsent.whatsapp_opt_in === false) {
        optedOut = true;
      }
    }

    if (optedOut) {
      await svc
        .from("notification_jobs")
        .update({
          status: "SKIPPED_OPT_OUT",
          last_error: "Patient opted out of WhatsApp notifications",
        })
        .eq("id", job.id);
      skippedOptOut++;
      continue;
    }

    const [{ data: config }, vaultSecrets] = await Promise.all([
      svc
        .from("whatsapp_ai_configs")
        .select("whatsapp_phone_number_id")
        .eq("clinic_id", job.clinic_id)
        .eq("is_deleted", false)
        .limit(1)
        .maybeSingle(),
      getClinicVaultSecrets(svc, String(job.clinic_id)),
    ]);

    const phoneId = String(
      config?.whatsapp_phone_number_id || Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "",
    ).trim();
    const token = String(
      vaultSecrets.whatsapp_access_token || Deno.env.get("WHATSAPP_ACCESS_TOKEN") || "",
    ).trim();

    if (!phoneId || !token) {
      const nextRetry = Number(job.retry_count ?? 0) + 1;
      const backoffMs = Math.pow(2, nextRetry) * 5 * 60_000;
      await svc
        .from("notification_jobs")
        .update({
          status: nextRetry >= Number(job.max_retries ?? 3) ? "PERMANENTLY_FAILED" : "FAILED",
          retry_count: nextRetry,
          scheduled_for: new Date(Date.now() + backoffMs).toISOString(),
          last_error: "Missing Meta WhatsApp Cloud API credentials",
        })
        .eq("id", job.id);
      failedCount++;
      continue;
    }

    // Use approved Meta template if provided/configured, otherwise text within active service window
    const messageBody =
      String(job.rendered_message ?? "").trim() ||
      `Appointment reminder (${job.event_type}) — please confirm with clinic desk.`;

    const metaPayload =
      job.template_params && Array.isArray(job.template_params?.components) && job.template_name
        ? {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: toMetaRecipientDigits(recipientE164),
            type: "template",
            template: {
              name: job.template_name,
              language: { code: String(job.template_params?.language ?? "en_US") },
              components: job.template_params.components,
            },
          }
        : {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: toMetaRecipientDigits(recipientE164),
            type: "text",
            text: { preview_url: false, body: messageBody },
          };

    try {
      const resp = await fetch(
        `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(phoneId)}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(metaPayload),
        },
      );
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) {
        const wamid = data?.messages?.[0]?.id ?? null;
        await svc
          .from("notification_jobs")
          .update({
            status: "SENT",
            provider_message_id: wamid,
            sent_at: new Date().toISOString(),
            last_error: null,
          })
          .eq("id", job.id);
        sentCount++;
      } else {
        const nextRetry = Number(job.retry_count ?? 0) + 1;
        const maxR = Number(job.max_retries ?? 3);
        const permanent = resp.status >= 400 && resp.status < 500 && resp.status !== 429;
        const exhausted = permanent || nextRetry >= maxR;
        const backoffMs = Math.pow(2, nextRetry) * 5 * 60_000;
        await svc
          .from("notification_jobs")
          .update({
            status: exhausted ? "PERMANENTLY_FAILED" : "FAILED",
            retry_count: nextRetry,
            scheduled_for: exhausted ? job.scheduled_for : new Date(Date.now() + backoffMs).toISOString(),
            last_error: data?.error?.message || `Meta HTTP ${resp.status}`,
          })
          .eq("id", job.id);
        if (exhausted) permanentlyFailed++;
        else failedCount++;
      }
    } catch (err: any) {
      const nextRetry = Number(job.retry_count ?? 0) + 1;
      const maxR = Number(job.max_retries ?? 3);
      const backoffMs = Math.pow(2, nextRetry) * 5 * 60_000;
      await svc
        .from("notification_jobs")
        .update({
          status: nextRetry >= maxR ? "PERMANENTLY_FAILED" : "FAILED",
          retry_count: nextRetry,
          scheduled_for: new Date(Date.now() + backoffMs).toISOString(),
          last_error: err?.message || "Network error during reminder send",
        })
        .eq("id", job.id);
      failedCount++;
    }
    console.log(`[reminder-worker] Job ${job.id} target=${redactPhone(recipientE164)} processed`);
  }

  return jsonResponse(
    {
      ok: true,
      enqueued: enqueued ?? 0,
      sent: sentCount,
      skipped_opt_out: skippedOptOut,
      failed_retrying: failedCount,
      permanently_failed: permanentlyFailed,
      ai_jobs: aiSweep,
      automation_jobs: automationSummary,
    },
    200,
    req,
  );
});
