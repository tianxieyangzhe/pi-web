import { applicationChanges } from '@/application/application-changes';

type Activity = { abort: () => void; done: Promise<void> };
const state = globalThis as typeof globalThis & { __userActivitiesV1?: Map<string, Set<Activity>> };
const tasks = state.__userActivitiesV1 ??= new Map();

/** Process-local activity registry. stop resolves only after registered work settles. */
export const userActivities = {
  has(userId: string) { return (tasks.get(userId)?.size ?? 0) > 0; },
  track(userId: string, activity: Activity) {
    const current = tasks.get(userId) ?? new Set<Activity>();
    current.add(activity);
    tasks.set(userId, current);
    const settled = () => {
      current.delete(activity);
      if (!current.size) {
        tasks.delete(userId);
        applicationChanges.publish({ topic: 'users' });
      }
    };
    // Observe both outcomes without creating a rejected, unobserved finally promise.
    void activity.done.then(settled, settled);
  },
  async stop(userId: string) {
    const current = tasks.get(userId);
    if (!current?.size) return;
    const pending = [...current];
    for (const activity of pending) {
      try { activity.abort(); } catch { /* Still wait for this activity to settle. */ }
    }
    await Promise.allSettled(pending.map(activity => activity.done));
  },
};
