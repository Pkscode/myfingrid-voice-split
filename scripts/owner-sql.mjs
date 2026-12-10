// Paste-ready SQL for the owner (Supabase dashboard, SQL Editor), built only from supabase/migrations and
// supabase/tests. `npm run owner-sql` rewrites supabase/owner-steps/; test/owner-sql.test.js keeps them in step.
// Nothing is added to the migrations except checks before them and one begin/commit around each file.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => readFileSync(root + file, 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
const rule = '-- ' + '='.repeat(110);
const body = (name) => read(`supabase/migrations/${name}.sql`).split('\n').filter((line) => line !== 'begin;' && line !== 'commit;').join('\n');
const proc = (name) => `exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = '${name}')`;
const guestCheck = (digit) => `not exists (select 1 from pg_constraint where conrelid = to_regclass('public.guest_ledgers')
    and conname = 'guest_ledgers_ledger_check' and pg_get_constraintdef(oid) like '%''${digit}''%')`;

// Each earlier migration with the condition that means it is missing. File 0 applies only those.
export const EARLIER = [
  ['20261127161829_private_guest_ledger', `to_regclass('public.guest_ledgers') is null`],
  ['20261127162402_guest_ledger_constraints', `not exists (select 1 from pg_constraint where conrelid = to_regclass('public.guest_ledgers') and conname = 'guest_ledger_required_keys')`],
  ['20261127163844_limit_guest_privileges', `has_table_privilege('authenticated', 'public.guest_ledgers', 'delete')`],
  ['20261128170000_guest_ledger_membership_version', guestCheck(2)],
  ['20261129152814_voice_ai_usage', `to_regclass('private.voice_ai_usage') is null`],
  ['20261209120000_guest_ledger_schema_3', guestCheck(3)],
  ['20261209140000_khata_server', `to_regclass('public.khata_ledgers') is null`],
  ['20261209180000_khata_link_claims', `not ${proc('claim_khata_links')}`],
];
// Optional, so left to the owner: raises the shared AI caps and nothing later needs it.
export const SKIPPED = ['20261209160000_demo_day_ai_quota'];
export const LATER = ['20261210090000_guest_ledger_history', '20261210120000_profiles', '20261210130000_profile_upi', '20261210150000_merchant_accounts', '20261210170000_merchant_staff'];
const TESTS = ['khata_rls', 'guest_ledger_history', 'profiles', 'profile_upi', 'merchant_accounts', 'merchant_staff'];

export function buildOwnerSql() {
  const steps = EARLIER.map(([name, missing], index) => {
    const sql = body(name);
    if (sql.includes('$mig$') || sql.includes('$catchup$')) throw new Error(`${name} uses a reserved quote tag`);
    return `  ${rule}\n  -- supabase/migrations/${name}.sql\n  ${rule}\n  if ${missing} then\n    execute $mig$\n${sql}\n$mig$;\n    insert into pg_temp.catch_up_applied values (${index + 1}, '${name}');\n  end if;`;
  });
  const catchUp = `-- Voice Split: catch up on the earlier migrations (27 November to 9 December 2026) before 1-apply-migrations.sql.
-- Each one runs only if what it creates is missing, in order, all in one transaction: if anything fails, nothing is
-- applied. The bodies are the files in supabase/migrations, unchanged. Left out on purpose:
-- ${SKIPPED[0]} (optional; raises the shared AI caps to 30 a minute and 1,000 a day).
-- How: Supabase dashboard, SQL Editor, New query, paste this whole file, Run. The result lists what it applied.
-- Then run 1-apply-migrations.sql and 2-check-migrations.sql. Contains no keys or personal data.
begin;
drop table if exists pg_temp.catch_up_applied;
create temp table catch_up_applied (step int, migration text);

do $catchup$
begin
${steps.join('\n\n')}
end $catchup$;

commit;
select coalesce(string_agg(migration, ', ' order by step), 'Nothing: every earlier migration was already there') as applied
from pg_temp.catch_up_applied;
`;

  const apply = `-- Voice Split: apply the 10 December 2026 migrations (PRs #23, #25, #26, #31, #33), in order, as one transaction.
-- Built from the files in supabase/migrations; nothing else is added except the checks before and the single
-- begin/commit around them.
-- How: Supabase dashboard, SQL Editor, New query, paste this whole file, Run. Run 0-catch-up-migrations.sql first.
-- If anything fails, nothing is applied. Then run 2-check-migrations.sql. Contains no keys or personal data.
begin;

-- Stop before changing anything if an earlier migration is missing, or if these were already applied.
do $$
declare missing text[] := '{}';
begin
  if to_regclass('public.guest_ledgers') is null then missing := missing || 'public.guest_ledgers (the 20261127… guest ledger migrations)'::text; end if;
  if to_regclass('public.khata_ledgers') is null or to_regclass('public.khata_heads') is null or not ${proc('write_khata')} then
    missing := missing || 'the server khata (20261209140000_khata_server.sql)'::text;
  end if;
  if not ${proc('claim_khata_links')} then
    missing := missing || 'pay-link claims (20261209180000_khata_link_claims.sql)'::text;
  end if;
  if cardinality(missing) > 0 then
    raise exception 'Run 0-catch-up-migrations.sql first, then this file again. Missing: %', array_to_string(missing, '; ');
  end if;
  if to_regclass('public.profiles') is not null or to_regclass('public.merchant_members') is not null or to_regclass('public.merchant_invites') is not null
    or exists (select 1 from pg_trigger where tgname = 'guest_ledger_history_append_only') then
    raise exception 'Some of these migrations are already applied. Nothing was changed. Apply only the missing files from supabase/migrations, one at a time.';
  end if;
end $$;

${LATER.map((name) => `${rule}\n-- supabase/migrations/${name}.sql\n${rule}\n${body(name)}`).join('\n\n')}

commit;
`;

  const check = `-- Voice Split: SQL checks for the server khata and the 10 December 2026 migrations. Run after 1-apply-migrations.sql.
-- Each check uses fictional data and rolls back, so this changes nothing. Success: it finishes without an error.
-- An error names what failed; stop there and share the message.
${TESTS.map((name) => `${rule}\n-- supabase/tests/${name}.sql\n${rule}\n${read(`supabase/tests/${name}.sql`)}`).join('\n\n')}
`;
  return { '0-catch-up-migrations.sql': catchUp, '1-apply-migrations.sql': apply, '2-check-migrations.sql': check };
}

export const migrationNames = () => readdirSync(root + 'supabase/migrations').filter((f) => f.endsWith('.sql')).map((f) => f.slice(0, -4)).sort();

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [file, sql] of Object.entries(buildOwnerSql())) writeFileSync(`${root}supabase/owner-steps/${file}`, sql);
  console.log('Wrote supabase/owner-steps/0-catch-up-migrations.sql, 1-apply-migrations.sql and 2-check-migrations.sql.');
}
