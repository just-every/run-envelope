import type { Bindings } from './auth.server'
import type { Session } from './modules/operator-auth/index.mjs'
import { Records } from './envelope/records'
import { payrollDemoBindings } from './demo/bindings'
import { seedCompany } from './demo/company'
import { seedPreparation } from './demo/preparation'
import { seedCasework } from './demo/casework'
import { seedWorkerRecords } from './demo/worker-records'

export async function seedDemo(env: Bindings, { ownerEmail, now }: { ownerEmail: string; now: Date }): Promise<void> {
  if (env.RER_DEMO !== '1') return
  if (await env.DB.prepare('SELECT 1 FROM oa_first_run WHERE singleton=1').first()) return

  // Use the native session the demo host just established by its signed owner claim.
  const owner = await env.DB.prepare(`
    SELECT o.id AS operatorId,o.display_name AS displayName,o.version,o.created_at AS operatorCreatedAt,
           s.id,s.created_at AS createdAt,s.expires_at AS expiresAt
    FROM oc_owner_claims c JOIN oa_operators o ON o.id=c.operator_id
    JOIN oa_sessions s ON s.id=c.session_id AND s.operator_id=o.id
    WHERE c.completed=1 AND o.email=? AND o.role='owner' AND o.status='active'
      AND s.kind='native' AND s.operator_version=o.version AND s.revoked_at IS NULL AND s.expires_at>?
  `).bind(ownerEmail, now.getTime()).first<{
    id: string; operatorId: string; displayName: string; version: number
    operatorCreatedAt: number; createdAt: number; expiresAt: number
  }>()
  if (!owner) throw new Error('demo_owner_session_required')

  const session: Session = {
    id: owner.id, operatorId: owner.operatorId, kind: 'native',
    createdAt: owner.createdAt, expiresAt: owner.expiresAt,
    operator: {
      id: owner.operatorId, email: ownerEmail, displayName: owner.displayName,
      role: 'owner', status: 'active', version: owner.version, createdAt: owner.operatorCreatedAt,
    },
  }
  const records = new Records(await payrollDemoBindings(env), session)
  const sample = await seedCompany(records, now)
  await seedPreparation(records, sample)
  await Promise.all([seedCasework(records, sample), seedWorkerRecords(records, sample)])

  // The host discards any failed start. Expose first run only after all rows are ready.
  await env.DB.prepare('INSERT INTO oa_first_run (singleton, completed_by, completed_at) VALUES (1,?,?)')
    .bind(owner.operatorId, now.getTime()).run()
}
