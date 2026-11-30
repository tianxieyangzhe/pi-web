/** Next awaits this hook before accepting requests. Import Node-only persistence
 * here, never while building or initializing another runtime. */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    if (process.env.NEXT_PHASE === 'phase-production-build') return;
    const { getUserAuth } = await import('./bootstrap/users.server');
    getUserAuth();
  }
}
