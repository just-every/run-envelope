import type { Bindings } from '../auth.server'

/** The demo host supplies random key material unique to each disposable copy. */
export async function payrollDemoBindings(env: Bindings): Promise<Bindings> {
  if (env.RER_DEMO !== '1') return env
  if (!env.RER_NATIVE_KEY) throw new Error('demo_native_key_required')

  const encoder = new TextEncoder()
  const source = await crypto.subtle.importKey(
    'raw', encoder.encode(env.RER_NATIVE_KEY), 'HKDF', false, ['deriveBits'],
  )
  const key = await crypto.subtle.deriveBits({
    name: 'HKDF',
    hash: 'SHA-256',
    salt: encoder.encode('Envelope demo'),
    info: encoder.encode('Payroll record encryption'),
  }, source, 256)
  return { ...env, ENVELOPE_RECORD_KEY: btoa(String.fromCharCode(...new Uint8Array(key))) }
}
