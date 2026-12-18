import type { SupabaseClient } from '@supabase/supabase-js';
import { getFunctionUrl, SUPABASE_ANON_KEY } from './supabase';

export interface Phase7RouteCtx {
  userId: string;
  clinicId: string;
  clinicName: string;
  roles: string[];
}

function isMissingSchemaObject(error: any): boolean {
  const msg = String(error?.message || '').toLowerCase();
  const code = String(error?.code || '');
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST205' ||
    code === 'PGRST204' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('could not find the function')
  );
}

function wrapPhase7Error(error: any): Error {
  if (isMissingSchemaObject(error)) {
    return new Error(
      'Phase 7 schema migration (202612180028_cliniq_phase7_backup_restore_offline.sql) must be applied to your Supabase database before saving.',
    );
  }
  return new Error(error?.message || 'Phase 7 operation failed');
}

async function callBackupManagerEdge(
  client: SupabaseClient,
  payload: Record<string, unknown>,
) {
  const { data: sess } = await client.auth.getSession();
  const accessToken = sess?.session?.access_token;
  if (!accessToken) throw new Error('Authentication session expired. Please sign in again.');

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };
  if (SUPABASE_ANON_KEY) headers.apikey = SUPABASE_ANON_KEY;

  const resp = await fetch(getFunctionUrl('backup-manager'), {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || data?.message || `backup-manager returned HTTP ${resp.status}`);
  }
  return data;
}

export async function routeSupabasePhase7Request(
  client: SupabaseClient,
  path: string,
  method: string,
  _query: URLSearchParams,
  bodyObj: any,
  getMyContext: () => Promise<Phase7RouteCtx>,
): Promise<{ handled: boolean; data?: any }> {
  // ---------------- #25 & #26 CLOUD BACKUPS & VERIFIED RESTORE ----------------
  if (path === '/backups' && method === 'GET') {
    const ctx = await getMyContext();
    const [{ data: records, error: rErr }, { data: policy }, { data: restoreJobs }] = await Promise.all([
      client
        .from('backup_records')
        .select('*')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_deleted', false)
        .order('created_at', { ascending: false })
        .limit(60),
      client
        .from('backup_policies')
        .select('*')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_deleted', false)
        .maybeSingle(),
      client
        .from('restore_jobs')
        .select('*')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_deleted', false)
        .order('created_at', { ascending: false })
        .limit(40),
    ]);

    if (rErr && !isMissingSchemaObject(rErr)) {
      throw new Error(rErr.message);
    }

    return {
      handled: true,
      data: {
        records: records || [],
        policy: policy || {
          auto_backup_enabled: true,
          backup_time_ist: '02:00',
          retention_days: 30,
          include_document_manifest: true,
          alert_on_failure: true,
          alert_email: '',
        },
        restore_jobs: restoreJobs || [],
      },
    };
  }

  if (path === '/backups/policy' && method === 'PUT') {
    const { data, error } = await client.rpc('upsert_backup_policy_atomic', {
      p_payload: bodyObj || {},
    });
    if (error) throw wrapPhase7Error(error);
    return { handled: true, data };
  }

  if (path === '/backups/create' && method === 'POST') {
    return { handled: true, data: await callBackupManagerEdge(client, { action: 'create_backup' }) };
  }

  const verifyMatch = path.match(/^\/backups\/([0-9a-f-]+)\/verify$/i);
  if (verifyMatch && method === 'POST') {
    return {
      handled: true,
      data: await callBackupManagerEdge(client, { action: 'verify_backup', backup_id: verifyMatch[1] }),
    };
  }

  const previewMatch = path.match(/^\/backups\/([0-9a-f-]+)\/preview-restore$/i);
  if (previewMatch && method === 'POST') {
    return {
      handled: true,
      data: await callBackupManagerEdge(client, { action: 'preview_restore', backup_id: previewMatch[1] }),
    };
  }

  const restoreMatch = path.match(/^\/backups\/([0-9a-f-]+)\/restore$/i);
  if (restoreMatch && method === 'POST') {
    return {
      handled: true,
      data: await callBackupManagerEdge(client, {
        action: 'execute_restore',
        backup_id: restoreMatch[1],
        confirmation_phrase: bodyObj?.confirmation_phrase || '',
      }),
    };
  }

  const rollbackMatch = path.match(/^\/backups\/restore-jobs\/([0-9a-f-]+)\/rollback$/i);
  if (rollbackMatch && method === 'POST') {
    return {
      handled: true,
      data: await callBackupManagerEdge(client, {
        action: 'rollback_restore',
        restore_job_id: rollbackMatch[1],
      }),
    };
  }

  // ---------------- #27 CONFLICT-SAFE OFFLINE SYNC ----------------
  if (path === '/offline/sync-item' && method === 'POST') {
    const { data, error } = await client.rpc('sync_offline_operation_atomic', {
      p_payload: bodyObj || {},
    });
    if (error) throw wrapPhase7Error(error);
    return { handled: true, data };
  }

  return { handled: false };
}
