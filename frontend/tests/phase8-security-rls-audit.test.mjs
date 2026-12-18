import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

test('All Phase 2-7 migrations enable RLS on every table and revoke PUBLIC/anon on every function', () => {
  const migDir = path.join(REPO_ROOT, 'supabase', 'migrations');
  const files = fs
    .readdirSync(migDir)
    .filter((f) => /^20261218002[3-8].*\.sql$/.test(f))
    .sort();

  assert.equal(files.length, 6, 'Expected migrations 0023 through 0028');

  for (const fname of files) {
    const sql = fs.readFileSync(path.join(migDir, fname), 'utf8');
    const tables = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS public\.([a-z0-9_]+)/g)].map((m) => m[1]);
    for (const tbl of tables) {
      assert.match(
        sql,
        new RegExp(`ALTER TABLE public\\.${tbl} ENABLE ROW LEVEL SECURITY`),
        `${fname}: missing ENABLE ROW LEVEL SECURITY on ${tbl}`,
      );
    }

    const fns = [...sql.matchAll(/CREATE OR REPLACE FUNCTION public\.([a-z0-9_]+)\(/g)].map((m) => m[1]);
    for (const fn of fns) {
      assert.match(
        sql,
        new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon`),
        `${fname}: missing REVOKE ALL FROM PUBLIC, anon on ${fn}`,
      );
      if (fn.endsWith('_service')) {
        assert.match(
          sql,
          new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon, authenticated`),
          `${fname}: service-only function ${fn} must revoke authenticated`,
        );
      }
    }
  }
});

test('All Supabase Edge Functions enforce CORS & auth/signature controls and match config.toml', () => {
  const fnRoot = path.join(REPO_ROOT, 'supabase', 'functions');
  const dirs = fs
    .readdirSync(fnRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== '_shared')
    .map((d) => d.name)
    .sort();

  assert.equal(dirs.length, 8);

  const toml = fs.readFileSync(path.join(REPO_ROOT, 'supabase', 'config.toml'), 'utf8');
  for (const name of dirs) {
    const indexTs = fs.readFileSync(path.join(fnRoot, name, 'index.ts'), 'utf8');
    assert.match(indexTs, /getCorsHeaders/, `${name}: missing getCorsHeaders`);
    assert.match(
      indexTs,
      /(authenticateStaffCaller|authenticateAdminOrVendorCaller|verifyMetaHmacSha256|timingSafeEqualStr|sha256Hex)/,
      `${name}: missing auth or cryptographic verification`,
    );
    assert.match(toml, new RegExp(`\\[functions\\.${name}\\]`), `config.toml missing [functions.${name}]`);
  }
});

test('Phase 8 documentation & verification deliverables exist without outdated baseline placeholders', () => {
  const secDoc = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'SECURITY_AND_RLS.md'), 'utf8');
  const depDoc = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'DEPLOYMENT_GUIDE.md'), 'utf8');
  const readme = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
  const tracker = fs.readFileSync(path.join(REPO_ROOT, 'CLINIQ_COMPLETE_FEATURE_IMPLEMENTATION.md'), 'utf8');

  assert.match(secDoc, /cliniq-backups/);
  assert.match(secDoc, /trg_audit_logs_append_only/);
  assert.match(depDoc, /supabase db push/);
  assert.match(depDoc, /backup-manager/);
  assert.match(readme, /CLINIQ by AI VARSH/);
  assert.doesNotMatch(readme, /Ponytail/);
  assert.match(tracker, /Feature-by-Feature Implementation Matrix/);
});
