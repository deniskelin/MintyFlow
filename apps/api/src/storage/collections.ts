import {
  goalContributionsSchema,
  scenarioChangesSchema,
  templateDataSchema,
  type GoalContribution,
  type ScenarioChange,
  type TemplateData,
} from '@mintyflow/contracts';
import type { Prisma } from '../generated/prisma/client.js';
import { parseStored, serializeJson } from './common.js';

export const GoalStore = {
  decodeContributions(raw: unknown): GoalContribution[] {
    return parseStored(raw, goalContributionsSchema, 'PlanGoal.contributions');
  },
  encodeContributions(contributions: readonly GoalContribution[]): Prisma.InputJsonValue {
    return serializeJson(contributions);
  },
};

export const ScenarioStore = {
  decodeChanges(raw: unknown): ScenarioChange[] {
    return parseStored(raw, scenarioChangesSchema, 'PlanScenario.changes');
  },
  encodeChanges(changes: readonly ScenarioChange[]): Prisma.InputJsonValue {
    return serializeJson(changes);
  },
};

export const TemplateStore = {
  decodeData(raw: unknown): TemplateData {
    return parseStored(raw, templateDataSchema, 'OperationTemplate.data');
  },
  encodeData(data: TemplateData): Prisma.InputJsonValue {
    return serializeJson(data);
  },
};
