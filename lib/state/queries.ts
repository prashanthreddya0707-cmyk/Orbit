/**
 * Query keys, one namespace per data-layer module.
 *
 * Keys mirror `lib/data/*` deliberately, so invalidation after a mutation is
 * targeted rather than a blanket refetch. TanStack Query matches keys by prefix:
 * invalidating `['tasks']` catches `['tasks', '2026-08-19']` and
 * `['tasks', 'next', '2026-08-19']` together, which is what "the task list
 * changed" actually means, while leaving wellness and routines untouched.
 */
export const qk = {
  // tasks
  tasks: () => ['tasks'] as const,
  tasksOn: (date: string) => ['tasks', date] as const,
  nextTask: (date: string) => ['tasks', 'next', date] as const,

  // routines
  routines: () => ['routines'] as const,
  routineList: () => ['routines', 'list'] as const,
  routineInstances: (from?: string, to?: string) => ['routines', 'instances', from, to] as const,
  routineHistory: (routineId: string) => ['routines', 'history', routineId] as const,

  // wellness
  wellness: () => ['wellness'] as const,
  wellnessEntry: (date: string) => ['wellness', 'entry', date] as const,
  wellnessScore: (date: string) => ['wellness', 'score', date] as const,
  wellnessScores: (from?: string, to?: string) => ['wellness', 'scores', from, to] as const,
  wellnessGoals: () => ['wellness', 'goals'] as const,
  wellnessOneThing: (date: string) => ['wellness', 'one-thing', date] as const,
  wellnessInsight: (date: string) => ['wellness', 'insight', date] as const,
  wellnessRisk: () => ['wellness', 'risk'] as const,

  // profile
  profile: () => ['profile'] as const,
  goals: () => ['goals'] as const,
  parentSettings: () => ['parent-settings'] as const,

  // notifications
  notifications: () => ['notifications'] as const,
  unreadCount: () => ['notifications', 'unread'] as const,
  parentAlerts: () => ['parent-alerts'] as const,

  // reviews
  review: (kind: string) => ['reviews', kind] as const,
  chat: (reviewId: string) => ['reviews', 'chat', reviewId] as const,

  // telegram
  telegram: () => ['telegram'] as const,
  telegramPairingCode: () => ['telegram', 'pairing-code'] as const,

  // legal
  legal: () => ['legal'] as const,
  legalDoc: (docType: string) => ['legal', 'published', docType] as const,
  legalVersions: (docType: string) => ['legal', 'versions', docType] as const,

  // admin
  admin: () => ['admin'] as const,
  adminKpis: () => ['admin', 'kpis'] as const,
  adminUsers: (query: string) => ['admin', 'users', query] as const,
  adminApiKeys: () => ['admin', 'api-keys'] as const,
  adminCommands: () => ['admin', 'commands'] as const,
  adminActivity: (limit: number) => ['admin', 'activity', limit] as const,
  adminAnalytics: (from?: string, to?: string) => ['admin', 'analytics', from, to] as const,
} as const;
