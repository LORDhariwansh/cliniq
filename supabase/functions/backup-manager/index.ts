import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  authenticateStaffCaller,
  createServiceClient,
  getCorsHeaders,
  jsonResponse,
  timingSafeEqualStr,
} from "../_shared/security.ts";

const BACKUP_BUCKET = "cliniq-backups";

async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function deriveClinicBackupAesKey(clinicId: string): Promise<CryptoKey> {
  const masterSecret =
    (Deno.env.get("BACKUP_ENCRYPTION_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  if (!masterSecret) {
    throw new Error("Server backup encryption master key is not configured");
  }
  const baseKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(masterSecret),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return await crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: new TextEncoder().encode(`cliniq-backup-${clinicId}`),
      iterations: 100000,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function encryptSnapshotBytes(clinicId: string, plainBytes: Uint8Array): Promise<Uint8Array> {
  const key = await deriveClinicBackupAesKey(clinicId);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plainBytes),
  );
  const out = new Uint8Array(12 + encrypted.length);
  out.set(iv, 0);
  out.set(encrypted, 12);
  return out;
}

async function decryptSnapshotBytes(clinicId: string, packed: Uint8Array): Promise<Uint8Array> {
  if (packed.length < 28) {
    throw new Error("Encrypted backup artifact is truncated or corrupt");
  }
  const key = await deriveClinicBackupAesKey(clinicId);
  const iv = packed.slice(0, 12);
  const ciphertext = packed.slice(12);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  return new Uint8Array(plain);
}

async function runClinicBackup(
  svc: any,
  clinicId: string,
  backupType: "MANUAL" | "SCHEDULED" | "PRE_RESTORE_SNAPSHOT",
  initiatedBy: string | null,
  retentionDays = 30,
) {
  const { data: snapshot, error: expErr } = await svc.rpc("export_clinic_backup_snapshot_service", {
    p_clinic_id: clinicId,
  });
  if (expErr || !snapshot) {
    throw new Error(expErr?.message || "Unable to export clinic backup snapshot");
  }

  const plainJson = JSON.stringify(snapshot);
  const plainBytes = new TextEncoder().encode(plainJson);
  const checksum = await sha256HexBytes(plainBytes);
  const encryptedBytes = await encryptSnapshotBytes(clinicId, plainBytes);

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const filename = `${clinicId}/${backupType.toLowerCase()}-${stamp}.cliniqbak.enc`;
  const expiresAt = new Date(Date.now() + retentionDays * 86400000).toISOString();

  const { error: upErr } = await svc.storage
    .from(BACKUP_BUCKET)
    .upload(filename, encryptedBytes, {
      contentType: "application/octet-stream",
      upsert: false,
    });
  if (upErr) {
    throw new Error(`Storage upload failed: ${upErr.message}`);
  }

  const counts = snapshot.record_counts || {};
  const tablesList = Object.keys(snapshot.tables || {});
  const { data: record, error: insErr } = await svc
    .from("backup_records")
    .insert({
      clinic_id: clinicId,
      backup_file: filename,
      file_size_bytes: encryptedBytes.byteLength,
      checksum,
      status: "COMPLETED",
      details: `${backupType} encrypted snapshot (${plainBytes.byteLength} bytes plaintext JSON)`,
      backup_type: backupType,
      storage_bucket: BACKUP_BUCKET,
      encryption_alg: "AES-256-GCM",
      includes_documents_manifest: true,
      tables_included: tablesList,
      record_counts: counts,
      retention_days: retentionDays,
      expires_at: expiresAt,
      initiated_by: initiatedBy,
    })
    .select("*")
    .single();

  if (insErr) {
    throw new Error(insErr.message);
  }

  await svc
    .from("backup_policies")
    .update({
      last_backup_at: new Date().toISOString(),
      last_backup_status: "COMPLETED",
      last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("clinic_id", clinicId)
    .eq("is_deleted", false);

  // Retention cleanup: preserve at least latest 3 completed backups while purging expired older ones
  const { data: allBackups } = await svc
    .from("backup_records")
    .select("id, backup_file, expires_at, backup_type")
    .eq("clinic_id", clinicId)
    .eq("is_deleted", false)
    .eq("status", "COMPLETED")
    .order("created_at", { ascending: false });

  if (Array.isArray(allBackups) && allBackups.length > 3) {
    const candidates = allBackups.slice(3).filter(
      (b: any) => b.expires_at && Date.parse(String(b.expires_at)) < Date.now(),
    );
    for (const old of candidates) {
      await svc.storage.from(BACKUP_BUCKET).remove([old.backup_file]).catch(() => {});
      await svc
        .from("backup_records")
        .update({ is_deleted: true, status: "PRUNED_RETENTION", updated_at: new Date().toISOString() })
        .eq("id", old.id);
    }
  }

  return { record, snapshot_counts: counts };
}

async function fetchAndVerifyBackup(svc: any, clinicId: string, backupId: string) {
  const { data: rec, error: recErr } = await svc
    .from("backup_records")
    .select("*")
    .eq("id", backupId)
    .eq("clinic_id", clinicId)
    .eq("is_deleted", false)
    .single();

  if (recErr || !rec) {
    throw new Error("Backup record not found in your clinic");
  }

  const { data: blob, error: dlErr } = await svc.storage.from(rec.storage_bucket || BACKUP_BUCKET).download(rec.backup_file);
  if (dlErr || !blob) {
    throw new Error(dlErr?.message || "Encrypted backup artifact missing from storage");
  }

  const packedBytes = new Uint8Array(await blob.arrayBuffer());
  const plainBytes = await decryptSnapshotBytes(clinicId, packedBytes);
  const actualChecksum = await sha256HexBytes(plainBytes);

  if (rec.checksum && !timingSafeEqualStr(actualChecksum, String(rec.checksum))) {
    throw new Error("Backup integrity check FAILED: SHA-256 checksum mismatch");
  }

  const snapshot = JSON.parse(new TextDecoder().decode(plainBytes));
  if (String(snapshot?.clinic_id || "") !== clinicId) {
    throw new Error("Tenant integrity mismatch inside decrypted snapshot");
  }

  return { record: rec, snapshot, actualChecksum, checksumVerified: true };
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: getCorsHeaders(req) });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, req);
  }

  const svc = createServiceClient();
  const cronSecret = (Deno.env.get("REMINDER_CRON_SECRET") ?? Deno.env.get("CLINIQ_INTERNAL_SECRET") ?? "").trim();
  const providedCron = req.headers.get("x-cliniq-cron-secret") ?? "";
  const isCron = Boolean(cronSecret && providedCron && timingSafeEqualStr(providedCron, cronSecret));

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const action = String(body?.action || "create_backup");

  if (isCron && action === "run_scheduled_backups") {
    const { data: policies } = await svc
      .from("backup_policies")
      .select("clinic_id, retention_days")
      .eq("auto_backup_enabled", true)
      .eq("is_deleted", false);

    const results: any[] = [];
    for (const pol of policies || []) {
      try {
        const res = await runClinicBackup(svc, pol.clinic_id, "SCHEDULED", null, pol.retention_days || 30);
        results.push({ clinic_id: pol.clinic_id, ok: true, backup_id: res.record.id });
      } catch (err: any) {
        const msg = String(err?.message || "Scheduled backup failed");
        await svc
          .from("backup_records")
          .insert({
            clinic_id: pol.clinic_id,
            backup_file: `failed-${Date.now()}.err`,
            file_size_bytes: 0,
            status: "FAILED",
            backup_type: "SCHEDULED",
            error_message: msg,
          })
          .catch(() => {});
        await svc
          .from("backup_policies")
          .update({ last_backup_status: "FAILED", last_error: msg, updated_at: new Date().toISOString() })
          .eq("clinic_id", pol.clinic_id);
        results.push({ clinic_id: pol.clinic_id, ok: false, error: msg });
      }
    }
    return jsonResponse({ ran: results.length, results }, 200, req);
  }

  // Strictly Clinic Admin only for interactive backup/restore actions
  const caller = await authenticateStaffCaller(req, svc, ["ADMIN"]);
  if (caller instanceof Response) return caller;

  try {
    if (action === "create_backup") {
      const { data: pol } = await svc
        .from("backup_policies")
        .select("retention_days")
        .eq("clinic_id", caller.clinicId)
        .eq("is_deleted", false)
        .maybeSingle();

      const res = await runClinicBackup(
        svc,
        caller.clinicId,
        "MANUAL",
        caller.userId,
        pol?.retention_days || 30,
      );
      await svc.from("audit_logs").insert({
        clinic_id: caller.clinicId,
        user_id: caller.userId,
        action: "CREATE_BACKUP",
        entity_type: "BackupRecord",
        entity_id: res.record.id,
        details: `Created AES-256-GCM encrypted backup (${res.record.file_size_bytes} bytes)`,
      });
      return jsonResponse({ success: true, ...res }, 200, req);
    }

    if (action === "verify_backup") {
      const backupId = String(body?.backup_id || "");
      const verified = await fetchAndVerifyBackup(svc, caller.clinicId, backupId);
      await svc.from("restore_jobs").insert({
        clinic_id: caller.clinicId,
        backup_record_id: backupId,
        restore_mode: "VERIFY_ONLY",
        status: "VERIFIED",
        checksum_verified: true,
        restored_counts: verified.snapshot.record_counts || {},
        initiated_by: caller.userId,
        completed_at: new Date().toISOString(),
      });
      return jsonResponse(
        {
          verified: true,
          checksum: verified.actualChecksum,
          exported_at: verified.snapshot.exported_at,
          record_counts: verified.snapshot.record_counts || {},
        },
        200,
        req,
      );
    }

    if (action === "preview_restore") {
      const backupId = String(body?.backup_id || "");
      const verified = await fetchAndVerifyBackup(svc, caller.clinicId, backupId);
      return jsonResponse(
        {
          verified: true,
          backup_id: backupId,
          exported_at: verified.snapshot.exported_at,
          checksum: verified.actualChecksum,
          snapshot_counts: verified.snapshot.record_counts || {},
        },
        200,
        req,
      );
    }

    if (action === "execute_restore") {
      const backupId = String(body?.backup_id || "");
      const confirmationPhrase = String(body?.confirmation_phrase || "").trim();
      if (confirmationPhrase !== "RESTORE PRODUCTION DATA") {
        return jsonResponse(
          { error: 'Explicit confirmation phrase "RESTORE PRODUCTION DATA" is required.' },
          400,
          req,
        );
      }

      const verified = await fetchAndVerifyBackup(svc, caller.clinicId, backupId);
      // Mandatory safety rollback point before modifying production data
      const preSnap = await runClinicBackup(svc, caller.clinicId, "PRE_RESTORE_SNAPSHOT", caller.userId, 60);

      const { data: restoreRes, error: rErr } = await svc.rpc("restore_clinic_backup_snapshot_service", {
        p_clinic_id: caller.clinicId,
        p_actor_user_id: caller.userId,
        p_backup_id: backupId,
        p_pre_restore_backup_id: preSnap.record.id,
        p_snapshot: verified.snapshot,
        p_confirmation_phrase: confirmationPhrase,
      });
      if (rErr) {
        await svc.from("restore_jobs").insert({
          clinic_id: caller.clinicId,
          backup_record_id: backupId,
          pre_restore_backup_id: preSnap.record.id,
          restore_mode: "FULL_RESTORE",
          status: "FAILED",
          checksum_verified: true,
          error_message: rErr.message,
          initiated_by: caller.userId,
        });
        return jsonResponse({ error: rErr.message }, 400, req);
      }
      return jsonResponse({ success: true, ...restoreRes }, 200, req);
    }

    if (action === "rollback_restore") {
      const restoreJobId = String(body?.restore_job_id || "");
      const { data: job } = await svc
        .from("restore_jobs")
        .select("*")
        .eq("id", restoreJobId)
        .eq("clinic_id", caller.clinicId)
        .single();
      if (!job?.pre_restore_backup_id) {
        return jsonResponse({ error: "Pre-restore rollback snapshot not found" }, 404, req);
      }
      const verified = await fetchAndVerifyBackup(svc, caller.clinicId, job.pre_restore_backup_id);
      const { data: rbRes, error: rbErr } = await svc.rpc("restore_clinic_backup_snapshot_service", {
        p_clinic_id: caller.clinicId,
        p_actor_user_id: caller.userId,
        p_backup_id: job.pre_restore_backup_id,
        p_pre_restore_backup_id: job.backup_record_id,
        p_snapshot: verified.snapshot,
        p_confirmation_phrase: "RESTORE PRODUCTION DATA",
      });
      if (rbErr) return jsonResponse({ error: rbErr.message }, 400, req);
      await svc
        .from("restore_jobs")
        .update({ status: "ROLLED_BACK" })
        .eq("id", restoreJobId)
        .eq("clinic_id", caller.clinicId);
      return jsonResponse({ success: true, rolled_back: true, ...rbRes }, 200, req);
    }

    return jsonResponse({ error: `Unsupported action: ${action}` }, 400, req);
  } catch (err: any) {
    return jsonResponse({ error: err?.message || "Backup manager error" }, 400, req);
  }
});
