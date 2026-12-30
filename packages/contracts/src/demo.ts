import { z } from 'zod';
import { idSchema, isoDateTimeSchema } from './primitives.js';

export const demoFixtures = ['family', 'deficit', 'credit', 'large', 'empty'] as const;
export type DemoFixture = (typeof demoFixtures)[number];
export const demoFixtureSchema = z.enum(demoFixtures);

export const demoUserSchema = z.object({
  id: idSchema,
  email: z.null(),
  isAdmin: z.literal(false),
  timezone: z.string(),
});
export type DemoUser = z.infer<typeof demoUserSchema>;

export const demoSessionInactiveSchema = z.object({
  active: z.literal(false),
  expired: z.boolean().optional(),
});
export const demoSessionActiveSchema = z.object({
  active: z.literal(true),
  sessionId: idSchema,
  user: demoUserSchema,
  expiresAt: isoDateTimeSchema,
  fixture: z.string(),
  timezone: z.string(),
  debug: z.boolean(),
  fixtures: z.array(demoFixtureSchema).optional(),
});
export const demoSessionSchema = z.discriminatedUnion('active', [
  demoSessionInactiveSchema,
  demoSessionActiveSchema,
]);
export type DemoSession = z.infer<typeof demoSessionSchema>;
export type DemoSessionActive = z.infer<typeof demoSessionActiveSchema>;

export const demoStartInputSchema = z.object({
  fixture: z.string().min(1).max(40).optional(),
});
export type DemoStartInput = z.infer<typeof demoStartInputSchema>;

export const demoResetInputSchema = z.object({
  expectedSessionId: idSchema,
  fixture: z.string().min(1).max(40).optional(),
});
export type DemoResetInput = z.infer<typeof demoResetInputSchema>;

export const demoEndInputSchema = z.object({
  expectedSessionId: idSchema,
});
export type DemoEndInput = z.infer<typeof demoEndInputSchema>;

export const demoAdminStatusSchema = z.enum(['ALL', 'ACTIVE', 'EXPIRED']);
export const demoAdminSourceSchema = z.enum(['ALL', 'ACCOUNT', 'ANONYMOUS']);
export const adminDemoQuerySchema = z.object({
  page: z.string().regex(/^\d+$/).optional(),
  limit: z.string().regex(/^\d+$/).optional(),
  status: demoAdminStatusSchema.optional(),
  fixture: z.string().max(40).optional(),
  source: demoAdminSourceSchema.optional(),
  q: z.string().max(100).optional(),
});
export type AdminDemoQuery = z.infer<typeof adminDemoQuerySchema>;

export const adminDemoCountsSchema = z.object({
  portfolios: z.number().int().min(0),
  accounts: z.number().int().min(0),
  operations: z.number().int().min(0),
  categories: z.number().int().min(0),
  goals: z.number().int().min(0),
  envelopes: z.number().int().min(0),
  scenarios: z.number().int().min(0),
  series: z.number().int().min(0),
  snapshots: z.number().int().min(0),
  templates: z.number().int().min(0),
  importProfiles: z.number().int().min(0),
  importRules: z.number().int().min(0),
  notifications: z.number().int().min(0),
  pledges: z.number().int().min(0),
  links: z.number().int().min(0),
  total: z.number().int().min(0),
});
export type AdminDemoCounts = z.infer<typeof adminDemoCountsSchema>;

export const adminDemoSessionSchema = z.object({
  id: idSchema,
  fixture: z.string(),
  status: z.enum(['ACTIVE', 'EXPIRED']),
  createdAt: isoDateTimeSchema,
  expiresAt: isoDateTimeSchema,
  remainingMs: z.number().int(),
  source: z.object({ id: idSchema, email: z.string().nullable() }).nullable(),
  demoUserId: idSchema,
  approximateBytes: z.number().int().min(0),
  counts: adminDemoCountsSchema,
});
export type AdminDemoSession = z.infer<typeof adminDemoSessionSchema>;

export const adminDemoPageSchema = z.object({
  items: z.array(adminDemoSessionSchema),
  page: z.number().int().min(1),
  limit: z.number().int().min(1),
  total: z.number().int().min(0),
  totalPages: z.number().int().min(1),
  summary: z.object({
    active: z.number().int().min(0),
    expired: z.number().int().min(0),
    activeBytesApprox: z.number().int().min(0),
    totalBytesApprox: z.number().int().min(0),
  }),
  limits: z.object({
    enabled: z.boolean(),
    maxActive: z.number().int().min(0),
    maxStoredBytes: z.number().int().min(0),
    maxTotalStoredBytes: z.number().int().min(0),
  }),
});
export type AdminDemoPage = z.infer<typeof adminDemoPageSchema>;

export const adminDemoCleanupResponseSchema = z.object({
  removed: z.number().int().min(0),
});
export type AdminDemoCleanupResponse = z.infer<typeof adminDemoCleanupResponseSchema>;
