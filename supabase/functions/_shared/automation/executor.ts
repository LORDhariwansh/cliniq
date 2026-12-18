import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import {
  getClinicVaultSecrets,
  normalizeE164,
  redactPhone,
  toMetaRecipientDigits,
} from "../security.ts";

const META_GRAPH_VERSION = "v21.0";

function formatTime12Short(timeStr: string): string {
  const clean = String(timeStr || "").slice(0, 5);
  const [hRaw, mRaw] = clean.split(":");
  const hNum = Number(hRaw);
  const mNum = Number(mRaw);
  if (!Number.isFinite(hNum) || !Number.isFinite(mNum)) return clean;
  const suffix = hNum >= 12 ? "PM" : "AM";
  const h12 = hNum % 12 === 0 ? 12 : hNum % 12;
  return `${h12}:${String(mNum).padStart(2, "0")} ${suffix}`;
}

export interface AutomationExecutionSummary {
  claimed: number;
  completed: number;
  skipped: number;
  failed_retrying: number;
  dead_lettered: number;
}

async function resolveMetaConfig(svc: SupabaseClient, clinicId: string) {
  const [{ data: cfg }, vault] = await Promise.all([
    svc
      .from("whatsapp_ai_configs")
      .select("whatsapp_phone_number_id, whatsapp_enabled")
      .eq("clinic_id", clinicId)
      .eq("is_deleted", false)
      .limit(1)
      .maybeSingle(),
    getClinicVaultSecrets(svc, clinicId),
  ]);
  const phoneId = String(cfg?.whatsapp_phone_number_id || Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "").trim();
  const token = String(vault.whatsapp_access_token || Deno.env.get("WHATSAPP_ACCESS_TOKEN") || "").trim();
  return { phoneId, token, isActive: cfg?.whatsapp_enabled !== false };
}

async function checkPatientConsent(
  svc: SupabaseClient,
  clinicId: string,
  patientId: string | null | undefined,
  phoneE164: string,
) {
  const digits = toMetaRecipientDigits(phoneE164);
  const [{ data: waByPhone }, { data: waByPatient }, patConsentRes] = await Promise.all([
    svc
      .from("whatsapp_contacts")
      .select("id, consent_status, last_inbound_at")
      .eq("clinic_id", clinicId)
      .in("phone_number", [phoneE164, digits])
      .order("last_inbound_at", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle(),
    patientId
      ? svc
          .from("whatsapp_contacts")
          .select("id, consent_status, last_inbound_at")
          .eq("clinic_id", clinicId)
          .eq("patient_id", patientId)
          .order("last_inbound_at", { ascending: false, nullsFirst: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    patientId
      ? svc
          .from("patient_communication_consents")
          .select("whatsapp_opt_in, preferred_channel")
          .eq("clinic_id", clinicId)
          .eq("patient_id", patientId)
          .eq("is_deleted", false)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const waContact = waByPhone ?? waByPatient ?? null;

  const optedOut =
    waByPhone?.consent_status === "OPTED_OUT" ||
    waByPatient?.consent_status === "OPTED_OUT" ||
    (patConsentRes?.data !== null && patConsentRes?.data?.whatsapp_opt_in === false);

  const lastInboundMs = waContact?.last_inbound_at ? Date.parse(String(waContact.last_inbound_at)) : 0;
  const within24hWindow = lastInboundMs > 0 && Date.now() - lastInboundMs <= 24 * 60 * 60 * 1000;

  return { optedOut, within24hWindow, contactId: waContact?.id ?? null };
}

async function sendMetaGraphPayload(
  phoneId: string,
  token: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; status: number; wamid: string | null; error: string | null }> {
  const resp = await fetch(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(phoneId)}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    },
  );
  const data = await resp.json().catch(() => ({}));
  if (resp.ok) {
    return {
      ok: true,
      status: resp.status,
      wamid: data?.messages?.[0]?.id ?? null,
      error: null,
    };
  }
  const rawErr = String(data?.error?.message || `Meta HTTP ${resp.status}`).replace(/EAAP[A-Za-z0-9]+/g, "[REDACTED]");
  return { ok: false, status: resp.status, wamid: null, error: rawErr };
}

async function recordJobRetryOrDeadLetter(
  svc: SupabaseClient,
  job: any,
  errorMessage: string,
  forcePermanent = false,
): Promise<"dead_letter" | "retry"> {
  const nextRetry = Number(job.retry_count ?? 0) + 1;
  const maxRetries = Math.max(Number(job.max_retries ?? 3), 1);
  const dead = forcePermanent || nextRetry >= maxRetries;
  const backoffMs = Math.pow(2, nextRetry) * 5 * 60_000;
  await svc
    .from("automation_jobs")
    .update({
      status: dead ? "DEAD_LETTER" : "FAILED",
      retry_count: nextRetry,
      last_error: errorMessage.slice(0, 500),
      next_attempt_at: dead ? job.next_attempt_at : new Date(Date.now() + backoffMs).toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", job.id);
  return dead ? "dead_letter" : "retry";
}

async function markSkipped(svc: SupabaseClient, jobId: string, reason: string) {
  await svc
    .from("automation_jobs")
    .update({
      status: "SKIPPED",
      last_error: reason.slice(0, 400),
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", jobId);
}

async function markCompleted(
  svc: SupabaseClient,
  jobId: string,
  status: "COMPLETED" | "SENT",
  result: Record<string, unknown>,
  wamid: string | null = null,
) {
  await svc
    .from("automation_jobs")
    .update({
      status,
      provider_message_id: wamid,
      execution_result: result,
      last_error: null,
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", jobId);
}

async function logWhatsAppDispatchAudit(
  svc: SupabaseClient,
  job: any,
  recipientE164: string,
  wamid: string | null,
  bodyText: string,
  msgType: string,
  ok: boolean,
  errMsg: string | null,
) {
  const dedupKey = `autojob_${job.id}`;
  const { data: existingJob } = await svc
    .from("notification_jobs")
    .select("id")
    .eq("clinic_id", job.clinic_id)
    .eq("dedup_key", dedupKey)
    .maybeSingle();

  const rowPayload = {
    clinic_id: job.clinic_id,
    patient_id: job.patient_id ?? null,
    appointment_id: job.entity_type === "Appointment" ? job.entity_id : null,
    channel: "WHATSAPP",
    event_type: job.event_type,
    recipient_phone: recipientE164,
    template_name: job.template_name || job.rule_key,
    rendered_message: bodyText.slice(0, 1500),
    status: ok ? "SENT" : "FAILED",
    provider_message_id: wamid,
    sent_at: ok ? new Date().toISOString() : null,
    last_error: errMsg,
    retry_count: ok ? 0 : 1,
    max_retries: Number(job.max_retries ?? 3),
    dedup_key: dedupKey,
  };

  if (existingJob?.id) {
    await svc.from("notification_jobs").update(rowPayload).eq("id", existingJob.id);
  } else {
    await svc.from("notification_jobs").insert(rowPayload);
  }

  // Append into conversation timeline if WhatsApp conversation exists
  const { data: contact } = await svc
    .from("whatsapp_contacts")
    .select("id")
    .eq("clinic_id", job.clinic_id)
    .eq("phone_number", recipientE164)
    .maybeSingle();

  if (contact?.id) {
    const { data: conv } = await svc
      .from("whatsapp_conversations")
      .select("id")
      .eq("clinic_id", job.clinic_id)
      .eq("contact_id", contact.id)
      .eq("is_deleted", false)
      .order("last_message_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (conv?.id) {
      await svc.from("whatsapp_messages").insert({
        clinic_id: job.clinic_id,
        conversation_id: conv.id,
        whatsapp_message_id: wamid,
        direction: "OUTBOUND",
        sender_type: "AI_BOT",
        message_type: msgType,
        message_content: bodyText.slice(0, 2000),
        structured_payload: { automation_job_id: job.id, rule_key: job.rule_key },
        delivery_status: ok ? "SENT" : "FAILED",
        error_message: errMsg,
      });
    }
  }
}

export async function executePendingAutomationJobs(
  svc: SupabaseClient,
  scopedClinicId: string | null,
  appBaseUrl: string,
  priorityJobId: string | null = null,
  onlyPriorityJob = false,
): Promise<AutomationExecutionSummary> {
  const claimedJobs: any[] = [];

  if (priorityJobId) {
    let priorityQuery = svc
      .from("automation_jobs")
      .update({
        status: "PROCESSING",
        started_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", priorityJobId)
      .in("status", ["PENDING", "FAILED"])
      .eq("is_deleted", false);
    if (scopedClinicId) {
      priorityQuery = priorityQuery.eq("clinic_id", scopedClinicId);
    }
    const { data: priorityJob } = await priorityQuery.select("*").maybeSingle();
    if (priorityJob) {
      claimedJobs.push(priorityJob);
    }
  }

  if (!onlyPriorityJob) {
    const { data: jobs, error: claimErr } = await svc.rpc("claim_due_automation_jobs", {
      p_limit: 25,
      p_clinic_id: scopedClinicId,
    });
    if (!claimErr && Array.isArray(jobs)) {
      const seen = new Set(claimedJobs.map((j) => String(j.id)));
      for (const j of jobs) {
        if (!seen.has(String(j.id))) {
          claimedJobs.push(j);
        }
      }
    }
  }

  if (claimedJobs.length === 0) {
    return { claimed: 0, completed: 0, skipped: 0, failed_retrying: 0, dead_lettered: 0 };
  }

  const jobs = claimedJobs;

  let completed = 0;
  let skipped = 0;
  let failedRetrying = 0;
  let deadLettered = 0;

  for (const job of jobs) {
    try {
      const payload = (job.payload && typeof job.payload === "object") ? job.payload : {};

      // Fetch clinic name & automation settings once per job
      const [{ data: clinicRow }, { data: settingsRow }] = await Promise.all([
        svc.from("clinics").select("name, address, phone").eq("id", job.clinic_id).maybeSingle(),
        svc
          .from("clinic_settings")
          .select("auto_share_prescription_whatsapp, auto_share_receipt_whatsapp, auto_send_checkin_link, owner_report_phone, timezone")
          .eq("clinic_id", job.clinic_id)
          .eq("is_deleted", false)
          .maybeSingle(),
      ]);
      const clinicName = clinicRow?.name || "CLINIQ Clinic";

      // 1. IN-APP STAFF ALERT
      if (job.action_type === "STAFF_ALERT") {
        let title = "Clinic Alert";
        let message = "New clinic operational alert";
        let severity = "info";
        if (job.rule_key === "patient.checked_in.notify_doctor") {
          title = `Patient Checked In: ${payload.patient_name || "Patient"}`;
          message = `Token #${payload.token_number || "-"} has checked in for ${payload.doctor_name || "doctor"}.`;
          severity = "info";
        } else if (job.rule_key === "feedback.low_rating_alert") {
          title = `Low Patient Feedback Alert (${payload.rating ?? "-"}/5)`;
          message = payload.comment ? `Patient noted: "${String(payload.comment).slice(0, 140)}"` : "Patient submitted a low rating — follow-up recommended.";
          severity = "warning";
        } else if (job.rule_key === "inventory.low_stock.alert") {
          title = `Low Stock: ${payload.medicine_name || "Medicine"}`;
          message = `Current stock ${payload.current_stock ?? 0} units (reorder threshold ${payload.reorder_level ?? 10}).`;
          severity = "warning";
        } else if (job.rule_key === "inventory.expiring.alert") {
          title = `Batch Expiry (${payload.severity || "ALERT"}): ${payload.medicine_name || "Medicine"}`;
          message = `Batch ${payload.batch_number || "-"} (${payload.current_stock ?? 0} units) expires on ${payload.expiry_date || "-"}.`;
          severity = payload.severity === "EXPIRED" || payload.severity === "EXPIRING_7D" ? "danger" : "warning";
        }
        await markCompleted(svc, job.id, "COMPLETED", {
          alert_title: title,
          alert_message: message,
          severity,
          acknowledged: false,
          entity_type: job.entity_type,
          entity_id: job.entity_id,
        });
        completed++;
        continue;
      }

      // 2. DIGITAL CHECK-IN TOKEN PRE-CREATION & OPTIONAL SEND
      if (job.action_type === "CHECKIN_LINK") {
        const { data: tok } = await svc.rpc("get_or_create_checkin_token_service", {
          p_clinic_id: job.clinic_id,
          p_appointment_id: job.entity_id,
        });
        const publicToken = tok?.public_token || "";
        const checkinUrl = publicToken ? `${appBaseUrl.replace(/\/$/, "")}/checkin/${publicToken}` : "";

        if (!settingsRow?.auto_send_checkin_link) {
          await markCompleted(svc, job.id, "COMPLETED", {
            checkin_url: checkinUrl,
            public_token: publicToken,
            auto_sent: false,
          });
          completed++;
          continue;
        }

        const recipientE164 = normalizeE164(job.recipient_phone || payload.recipient_phone);
        if (!recipientE164) {
          await markCompleted(svc, job.id, "COMPLETED", { checkin_url: checkinUrl, auto_sent: false, reason: "missing_phone" });
          completed++;
          continue;
        }
        const consent = await checkPatientConsent(svc, job.clinic_id, job.patient_id, recipientE164);
        if (consent.optedOut) {
          await markCompleted(svc, job.id, "COMPLETED", { checkin_url: checkinUrl, auto_sent: false, reason: "opted_out" });
          completed++;
          continue;
        }
        const meta = await resolveMetaConfig(svc, job.clinic_id);
        if (!meta.phoneId || !meta.token || !consent.within24hWindow) {
          await markCompleted(svc, job.id, "COMPLETED", { checkin_url: checkinUrl, auto_sent: false, reason: "outside_window_or_unconfigured" });
          completed++;
          continue;
        }
        const msg = `Hi ${payload.patient_name || "there"}, heading to ${clinicName}? Check in online before arriving: ${checkinUrl}`;
        const sent = await sendMetaGraphPayload(meta.phoneId, meta.token, {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: toMetaRecipientDigits(recipientE164),
          type: "text",
          text: { preview_url: false, body: msg },
        });
        if (sent.ok) {
          await logWhatsAppDispatchAudit(svc, job, recipientE164, sent.wamid, msg, "TEXT", true, null);
          await markCompleted(svc, job.id, "SENT", { checkin_url: checkinUrl, auto_sent: true }, sent.wamid);
          completed++;
        } else {
          const outcome = await recordJobRetryOrDeadLetter(svc, job, sent.error || "Check-in link delivery failed");
          if (outcome === "dead_letter") deadLettered++;
          else failedRetrying++;
        }
        continue;
      }

      // 3. DAILY OWNER REPORT SUMMARY
      if (job.action_type === "OWNER_REPORT") {
        const targetDate = payload.report_date || null;
        const { data: report } = await svc.rpc("generate_daily_owner_report", {
          p_clinic_id: job.clinic_id,
          p_date: targetDate,
        });
        const ownerPhone = normalizeE164(
          settingsRow?.owner_report_phone || payload?.rule_conditions?.owner_phone || "",
        );
        if (!ownerPhone) {
          await markCompleted(svc, job.id, "COMPLETED", {
            report_date: report?.report_date || targetDate,
            owner_whatsapp_sent: false,
            note: "Daily owner report saved cleanly; configure owner phone to enable WhatsApp digest.",
          });
          completed++;
          continue;
        }
        const meta = await resolveMetaConfig(svc, job.clinic_id);
        if (!meta.phoneId || !meta.token) {
          await markCompleted(svc, job.id, "COMPLETED", {
            report_date: report?.report_date || targetDate,
            owner_whatsapp_sent: false,
            note: "Meta credentials not configured; report saved in Dashboard.",
          });
          completed++;
          continue;
        }
        // Executive summary is strictly PHI-free
        const digest = [
          `*${clinicName} Daily Summary (${report?.report_date || "Today"})*`,
          `• Appointments: ${report?.appointments_completed ?? 0}/${report?.appointments_total ?? 0} completed (${report?.appointments_cancelled ?? 0} cancelled)`,
          `• Collected Revenue: ₹${Number(report?.total_collected ?? 0).toLocaleString("en-IN")}`,
          `• Pending Balance: ₹${Number(report?.pending_payments_total ?? 0).toLocaleString("en-IN")} (${report?.overdue_invoices_count ?? 0} overdue)`,
          `• Inventory Alerts: ${report?.low_stock_count ?? 0} low-stock, ${report?.expiring_batches_count ?? 0} expiring soon`,
        ].join("\n");
        const sent = await sendMetaGraphPayload(meta.phoneId, meta.token, {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: toMetaRecipientDigits(ownerPhone),
          type: "text",
          text: { preview_url: false, body: digest },
        });
        if (sent.ok) {
          await svc
            .from("daily_owner_reports")
            .update({ whatsapp_delivery_status: "SENT" })
            .eq("clinic_id", job.clinic_id)
            .eq("report_date", report?.report_date);
          await markCompleted(svc, job.id, "SENT", { owner_whatsapp_sent: true, recipient: redactPhone(ownerPhone) }, sent.wamid);
          completed++;
        } else {
          const outcome = await recordJobRetryOrDeadLetter(svc, job, sent.error || "Owner digest send failed");
          if (outcome === "dead_letter") deadLettered++;
          else failedRetrying++;
        }
        continue;
      }

      // 4. WHATSAPP DOCUMENT DELIVERY (Prescriptions & Payment Receipts)
      if (job.action_type === "WHATSAPP_DOCUMENT") {
        const docType = String(payload?.rule_conditions?.doc_type || "PRESCRIPTION").toUpperCase();
        const isForce = Boolean(payload?.force_send);
        if (docType === "PRESCRIPTION" && !isForce && !settingsRow?.auto_share_prescription_whatsapp) {
          await markSkipped(svc, job.id, "Automatic prescription PDF WhatsApp sharing is disabled in clinic settings");
          skipped++;
          continue;
        }
        if (docType === "RECEIPT" && !isForce && !settingsRow?.auto_share_receipt_whatsapp) {
          await markSkipped(svc, job.id, "Automatic payment receipt WhatsApp sharing is disabled in clinic settings");
          skipped++;
          continue;
        }

        const recipientE164 = normalizeE164(job.recipient_phone || payload.recipient_phone);
        if (!recipientE164) {
          await markSkipped(svc, job.id, "No valid patient WhatsApp number on file");
          skipped++;
          continue;
        }

        const consent = await checkPatientConsent(svc, job.clinic_id, job.patient_id, recipientE164);
        if (consent.optedOut) {
          await markSkipped(svc, job.id, "Patient has opted out of WhatsApp notifications");
          skipped++;
          continue;
        }

        let storagePath = payload.storage_path ? String(payload.storage_path) : "";
        let docLabel = "CLINIQ-Document.pdf";
        let caption = `${clinicName} — Confidential Medical Document`;

        if (docType === "PRESCRIPTION" && payload.prescription_id) {
          const { data: rxRow } = await svc
            .from("prescriptions")
            .select("storage_path, prescription_number, is_signed")
            .eq("id", payload.prescription_id)
            .eq("clinic_id", job.clinic_id)
            .maybeSingle();
          if (!rxRow || rxRow.is_signed === false) {
            await markSkipped(svc, job.id, "Prescription is unsigned or missing — blocked document sharing");
            skipped++;
            continue;
          }
          storagePath = String(rxRow.storage_path || storagePath);
          docLabel = `${rxRow.prescription_number || "Prescription"}.pdf`;
          caption = `Hello ${payload.patient_name || ""}, your signed prescription (${rxRow.prescription_number}) from ${clinicName} is attached.`;
        } else if (docType === "RECEIPT" && payload.payment_id) {
          const { data: payRow } = await svc
            .from("payments")
            .select("storage_path, payment_number, amount")
            .eq("id", payload.payment_id)
            .eq("clinic_id", job.clinic_id)
            .maybeSingle();
          storagePath = String(payRow?.storage_path || storagePath);
          docLabel = `${payRow?.payment_number || "Receipt"}.pdf`;
          caption = `Hello ${payload.patient_name || ""}, thank you for your payment of ₹${Number(payRow?.amount ?? payload.amount ?? 0).toLocaleString("en-IN")} at ${clinicName}. Receipt attached.`;
        }

        if (!storagePath || !storagePath.startsWith("clinic/")) {
          // Document PDF might still be uploading immediately after client save; retry with short backoff
          const outcome = await recordJobRetryOrDeadLetter(svc, job, "Document PDF not yet uploaded to private storage", false);
          if (outcome === "dead_letter") deadLettered++;
          else failedRetrying++;
          continue;
        }

        const { data: fileExistsCheck } = await svc.storage.from("cliniq-documents").createSignedUrl(storagePath, 900);
        if (!fileExistsCheck?.signedUrl) {
          const outcome = await recordJobRetryOrDeadLetter(svc, job, "Private storage PDF not found for signing yet", false);
          if (outcome === "dead_letter") deadLettered++;
          else failedRetrying++;
          continue;
        }

        const meta = await resolveMetaConfig(svc, job.clinic_id);
        if (!meta.phoneId || !meta.token) {
          const outcome = await recordJobRetryOrDeadLetter(svc, job, "Missing Meta WhatsApp Cloud API credentials");
          if (outcome === "dead_letter") deadLettered++;
          else failedRetrying++;
          continue;
        }

        if (!consent.within24hWindow) {
          const approvedTmpl = payload?.rule_conditions?.approved_template_name;
          if (!approvedTmpl) {
            await markSkipped(svc, job.id, "24h WhatsApp customer service window closed and no approved document template mapped");
            skipped++;
            continue;
          }
          const tmplRes = await sendMetaGraphPayload(meta.phoneId, meta.token, {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: toMetaRecipientDigits(recipientE164),
            type: "template",
            template: {
              name: String(approvedTmpl),
              language: { code: "en_US" },
              components: [
                { type: "header", parameters: [{ type: "document", document: { link: fileExistsCheck.signedUrl, filename: docLabel } }] },
              ],
            },
          });
          if (tmplRes.ok) {
            await logWhatsAppDispatchAudit(svc, job, recipientE164, tmplRes.wamid, caption, "DOCUMENT", true, null);
            if (docType === "PRESCRIPTION" && payload.prescription_id) {
              await svc.from("prescriptions").update({ whatsapp_delivery_status: "SENT", whatsapp_message_id: tmplRes.wamid, whatsapp_last_error: null }).eq("id", payload.prescription_id);
            } else if (docType === "RECEIPT" && payload.payment_id) {
              await svc.from("payments").update({ whatsapp_delivery_status: "SENT", whatsapp_message_id: tmplRes.wamid, whatsapp_last_error: null }).eq("id", payload.payment_id);
            }
            await markCompleted(svc, job.id, "SENT", { doc_type: docType, filename: docLabel }, tmplRes.wamid);
            completed++;
          } else {
            const outcome = await recordJobRetryOrDeadLetter(svc, job, tmplRes.error || "Meta document template failed");
            if (outcome === "dead_letter") deadLettered++;
            else failedRetrying++;
          }
          continue;
        }

        const docSend = await sendMetaGraphPayload(meta.phoneId, meta.token, {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: toMetaRecipientDigits(recipientE164),
          type: "document",
          document: {
            link: fileExistsCheck.signedUrl,
            filename: docLabel,
            caption,
          },
        });
        if (docSend.ok) {
          await logWhatsAppDispatchAudit(svc, job, recipientE164, docSend.wamid, caption, "DOCUMENT", true, null);
          if (docType === "PRESCRIPTION" && payload.prescription_id) {
            await svc.from("prescriptions").update({ whatsapp_delivery_status: "SENT", whatsapp_message_id: docSend.wamid, whatsapp_last_error: null }).eq("id", payload.prescription_id);
          } else if (docType === "RECEIPT" && payload.payment_id) {
            await svc.from("payments").update({ whatsapp_delivery_status: "SENT", whatsapp_message_id: docSend.wamid, whatsapp_last_error: null }).eq("id", payload.payment_id);
          }
          await markCompleted(svc, job.id, "SENT", { doc_type: docType, filename: docLabel }, docSend.wamid);
          completed++;
        } else {
          if (docType === "PRESCRIPTION" && payload.prescription_id) {
            await svc.from("prescriptions").update({ whatsapp_delivery_status: "FAILED", whatsapp_last_error: docSend.error }).eq("id", payload.prescription_id);
          } else if (docType === "RECEIPT" && payload.payment_id) {
            await svc.from("payments").update({ whatsapp_delivery_status: "FAILED", whatsapp_last_error: docSend.error }).eq("id", payload.payment_id);
          }
          await logWhatsAppDispatchAudit(svc, job, recipientE164, null, caption, "DOCUMENT", false, docSend.error);
          const permanent = docSend.status >= 400 && docSend.status < 500 && docSend.status !== 429;
          const outcome = await recordJobRetryOrDeadLetter(svc, job, docSend.error || "Document send failed", permanent);
          if (outcome === "dead_letter") deadLettered++;
          else failedRetrying++;
        }
        continue;
      }

      // 5. FEEDBACK INVITE & WHATSAPP TEMPLATES (Confirmations, Reminders, Follow-ups, Overdue Dues)
      const recipientE164 = normalizeE164(job.recipient_phone || payload.recipient_phone);
      if (!recipientE164) {
        await markSkipped(svc, job.id, "Missing valid E.164 patient phone number");
        skipped++;
        continue;
      }

      const consent = await checkPatientConsent(svc, job.clinic_id, job.patient_id, recipientE164);
      if (consent.optedOut) {
        await markSkipped(svc, job.id, "Patient opted out of WhatsApp communications");
        skipped++;
        continue;
      }

      // Re-verify live DB entity state before messaging!
      if (job.entity_type === "Appointment" && job.entity_id) {
        const { data: liveAppt } = await svc
          .from("appointments")
          .select("status, appointment_date, start_time, token_number")
          .eq("id", job.entity_id)
          .eq("clinic_id", job.clinic_id)
          .maybeSingle();

        const liveSt = String(liveAppt?.status || "").toUpperCase();
        if (job.action_type === "FEEDBACK_INVITE") {
          if (liveSt !== "COMPLETED") {
            await markSkipped(svc, job.id, `Skipped feedback invite because appointment status is ${liveSt || "unknown"}`);
            skipped++;
            continue;
          }
        } else if (["CANCELLED", "NO_SHOW", "COMPLETED", "SKIPPED"].includes(liveSt)) {
          await markSkipped(svc, job.id, `Skipped reminder because appointment is ${liveSt}`);
          skipped++;
          continue;
        }
      }

      if (job.rule_key === "payment.overdue.reminder" && job.entity_id) {
        const { data: liveInv } = await svc
          .from("invoices")
          .select("balance_amount, status")
          .eq("id", job.entity_id)
          .eq("clinic_id", job.clinic_id)
          .maybeSingle();
        if (!liveInv || Number(liveInv.balance_amount ?? 0) <= 0 || String(liveInv.status).toUpperCase() === "PAID") {
          await svc.from("automation_jobs").update({ status: "CANCELLED", last_error: "Invoice already settled" }).eq("id", job.id);
          skipped++;
          continue;
        }
      }

      let messageText = "";
      let extraMeta: Record<string, unknown> = {};

      if (job.action_type === "FEEDBACK_INVITE") {
        const { data: fb } = await svc.rpc("get_or_create_feedback_invite", {
          p_clinic_id: job.clinic_id,
          p_patient_id: job.patient_id,
          p_appointment_id: job.entity_type === "Appointment" ? job.entity_id : payload.appointment_id ?? null,
          p_encounter_id: payload.encounter_id ?? null,
          p_doctor_id: payload.doctor_id ?? null,
        });
        const fbLink = fb?.feedback_token
          ? `${appBaseUrl.replace(/\/$/, "")}/feedback/${fb.feedback_token}`
          : "";
        const docName = String(payload.doctor_name || "our doctor");
        messageText = `Thank you for visiting ${clinicName}, ${payload.patient_name || "Patient"}! 🙏 Thank you for consulting with ${docName}. We hope your visit went smoothly.${fbLink ? ` You can share a quick 1–5 rating here anytime: ${fbLink}` : " Reply 1–5 anytime to rate your visit."}`;
        extraMeta = { feedback_id: fb?.id, feedback_url: fbLink };
      } else if (job.rule_key === "followup.created.whatsapp_confirmation") {
        // Strictly NON-PHI: only date, time, doctor, token, and ref (NEVER diagnosis/clinical notes)
        const docName = String(payload.doctor_name || "your doctor");
        const dateStr = String(payload.follow_up_date || "");
        const bookedNo = payload.followup_appointment_number ? String(payload.followup_appointment_number) : "";
        const bookedTime = payload.followup_start_time ? formatTime12Short(String(payload.followup_start_time)) : "";
        const tokenPart = payload.followup_token_number ? `, Token #${payload.followup_token_number}` : "";
        messageText = bookedNo && bookedTime
          ? `Hello ${payload.patient_name || "Patient"}, your follow-up visit at ${clinicName} with ${docName} has been automatically booked for ${dateStr} at ${bookedTime} (Ref ${bookedNo}${tokenPart}). Reply RESCHEDULE anytime if you need another time. Reply STOP to opt out.`
          : `Hello ${payload.patient_name || "Patient"}, your follow-up review at ${clinicName} with ${docName} is due on ${dateStr}. Reply BOOK anytime to choose your slot. Reply STOP to opt out.`;
      } else if (job.rule_key === "appointment.created.whatsapp_confirmation") {
        messageText = `Hello ${payload.patient_name || "Patient"}, your appointment at ${clinicName} with ${payload.doctor_name || "our dermatologist"} is confirmed for ${payload.appointment_date || ""} at ${String(payload.start_time || "").slice(0, 5)} (Token #${payload.token_number || "-"}). Reply RESCHEDULE or CANCEL anytime. Reply STOP to opt out.`;
      } else if (job.rule_key === "appointment.reminder.24h" || job.rule_key === "appointment.reminder.2h") {
        const windowLabel = job.rule_key === "appointment.reminder.2h" ? "in ~2 hours" : "tomorrow";
        messageText = `Reminder from ${clinicName}: Hello ${payload.patient_name || "Patient"}, your dermatology visit with ${payload.doctor_name || "your doctor"} is scheduled ${windowLabel} (${payload.appointment_date || ""} at ${String(payload.start_time || "").slice(0, 5)}). Reply YES to confirm or RESCHEDULE to adjust. Reply STOP to opt out.`;
      } else if (job.rule_key === "followup.due.whatsapp_reminder") {
        // Strictly NON-PHI: NEVER include diagnosis or treatment details
        messageText = `Hello ${payload.patient_name || "Patient"}, warm reminder from ${clinicName} that your follow-up consultation is due today (${payload.due_date || ""}). Reply BOOK to schedule your preferred slot anytime. Reply STOP to opt out.`;
      } else if (job.rule_key === "payment.overdue.reminder") {
        messageText = `Polite reminder from ${clinicName}: Hello ${payload.patient_name || "Patient"}, invoice ${payload.invoice_number || ""} has an outstanding balance of ₹${Number(payload.balance_amount ?? 0).toLocaleString("en-IN")} (due ${payload.due_date || ""}). Please contact front desk for payment assistance or receipt. Reply STOP to opt out.`;
      } else if (job.action_type === "NO_SHOW_PREVENTIVE_REMINDER") {
        messageText = `Confirmation check from ${clinicName}: Hello ${payload.patient_name || "Patient"}, your visit with ${payload.doctor_name || "your doctor"} is scheduled for ${payload.appointment_date || ""} at ${String(payload.start_time || "").slice(0, 5)} (Token #${payload.token_number || "-"}). Reply YES to confirm or RESCHEDULE to pick another time. Reply STOP to opt out.`;
      } else if (job.action_type === "TELEMEDICINE_LINK") {
        messageText = `Video consultation ready at ${clinicName}: Hello ${payload.patient_name || "Patient"}, your teleconsultation (${payload.room_code || "Video Room"}) with ${payload.doctor_name || "your doctor"} is scheduled for ${payload.appointment_date || ""} at ${String(payload.start_time || "").slice(0, 5)}. Review consent & join securely here: ${payload.join_url || `${appBaseUrl.replace(/\/$/, "")}/patient`}`;
      } else if (job.action_type === "LAB_REPORT_READY") {
        messageText = `Hello ${payload.patient_name || "Patient"}, your lab test report from ${clinicName} has been reviewed by the doctor and is ready to view/download in your Patient Portal. Reply STOP to opt out.`;
      } else if (job.action_type === "MEMBERSHIP_EXPIRY_REMINDER") {
        messageText = `Hello ${payload.patient_name || "Patient"}, your ${payload.plan_name || "CLINIQ Care"} membership at ${clinicName} is valid until ${payload.expiry_date || "soon"}. Contact reception to renew and retain your loyalty points (${payload.points_balance ?? 0} pts). Reply STOP to opt out.`;
      } else {
        messageText = `Update from ${clinicName}: please contact our front desk for details.`;
      }

      const meta = await resolveMetaConfig(svc, job.clinic_id);
      if (!meta.phoneId || !meta.token) {
        const outcome = await recordJobRetryOrDeadLetter(svc, job, "Missing Meta WhatsApp Cloud API credentials");
        if (outcome === "dead_letter") deadLettered++;
        else failedRetrying++;
        continue;
      }

      const approvedTemplate = payload?.rule_conditions?.approved_template_name;
      const shouldUseTemplate = Boolean(approvedTemplate && !consent.within24hWindow);
      if (!consent.within24hWindow && !approvedTemplate) {
        // Safe note: respect 24h Meta policy — mark skipped cleanly if outside 24h session & no Meta template configured
        await markSkipped(svc, job.id, "24-hour Meta customer-service window closed and no approved template mapped in rule");
        skipped++;
        continue;
      }

      const metaPayload: Record<string, unknown> = shouldUseTemplate
        ? {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: toMetaRecipientDigits(recipientE164),
            type: "template",
            template: {
              name: String(approvedTemplate),
              language: { code: "en_US" },
            },
          }
        : {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: toMetaRecipientDigits(recipientE164),
            type: "text",
            text: { preview_url: false, body: messageText },
          };

      const sent = await sendMetaGraphPayload(meta.phoneId, meta.token, metaPayload);
      if (sent.ok) {
        if (job.action_type === "TELEMEDICINE_LINK" && job.entity_id) {
          await svc
            .from("telemedicine_sessions")
            .update({ whatsapp_invite_sent_at: new Date().toISOString(), updated_at: new Date().toISOString() })
            .eq("id", job.entity_id)
            .eq("clinic_id", job.clinic_id);
        }
        await logWhatsAppDispatchAudit(svc, job, recipientE164, sent.wamid, messageText, shouldUseTemplate ? "TEMPLATE" : "TEXT", true, null);
        await markCompleted(svc, job.id, "SENT", { ...extraMeta, recipient: redactPhone(recipientE164) }, sent.wamid);
        completed++;
      } else {
        await logWhatsAppDispatchAudit(svc, job, recipientE164, null, messageText, shouldUseTemplate ? "TEMPLATE" : "TEXT", false, sent.error);
        const permanent = sent.status >= 400 && sent.status < 500 && sent.status !== 429;
        const outcome = await recordJobRetryOrDeadLetter(svc, job, sent.error || "WhatsApp send failed", permanent);
        if (outcome === "dead_letter") deadLettered++;
        else failedRetrying++;
      }
    } catch (err: any) {
      const outcome = await recordJobRetryOrDeadLetter(svc, job, String(err?.message || "Unexpected automation execution error"));
      if (outcome === "dead_letter") deadLettered++;
      else failedRetrying++;
    }
  }

  return {
    claimed: jobs.length,
    completed,
    skipped,
    failed_retrying: failedRetrying,
    dead_lettered: deadLettered,
  };
}
