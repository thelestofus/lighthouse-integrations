import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { CLOCK, type Clock } from '../platform/time/clock.js';
import { ActionRunner, COURSE_ID_PATTERN, fieldsOf, rejected } from './action-runner.js';
import type { InvestigationSession } from './investigation-session.js';
import type { ToolResult } from './investigation-tools.js';

export interface CourseChanges {
  readonly title?: string;
  readonly provider?: string;
  readonly category?: string;
  readonly durationHours?: number;
  readonly costEur?: number;
  readonly active?: boolean;
  readonly externalUrl?: string;
  readonly description?: string;
}

export interface NewCourseInput extends CourseChanges {
  readonly courseId: string;
  readonly title: string;
  readonly costEur: number;
  readonly active: boolean;
}

export interface CourseUpdateInput extends CourseChanges {
  readonly courseId: string;
}

export interface AssignmentInput {
  readonly courseId: string;
  readonly personIds: readonly string[];
  readonly type: 'MANDATORY' | 'RECOMMENDED';
  readonly targetDate?: string;
}

interface NewPathInput {
  readonly title: string;
  readonly modules: readonly { readonly courseId: string; readonly mandatory: boolean }[];
}

interface PathAssignmentInput {
  readonly pathId: string;
  readonly personId: string;
  readonly revision: number;
  readonly targetDate?: string;
  readonly daysFromToday?: number;
}

const pathPage = z.object({
  page: z.number(), totalPages: z.number(), totalItems: z.number(),
  items: z.array(z.object({
    pathId: z.string(), revision: z.number(), title: z.string(), available: z.boolean(),
    assignedOn: z.string().nullish(), dueOn: z.string().nullish(), percent: z.number().nullish(),
    modules: z.array(z.object({ courseId: z.string(), title: z.string(), mandatory: z.boolean(), active: z.boolean() })),
  })),
});

const courseView = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  provider: z.string().nullish(),
  providerContentId: z.string().nullish(),
  category: z.string().nullish(),
  durationHours: z.number().nullish(),
  costEur: z.number(),
  active: z.boolean(),
  url: z.string().nullish(),
  version: z.number(),
});

const CHANGE_KEYS = ['title', 'provider', 'category', 'durationHours', 'costEur', 'active', 'externalUrl', 'description'] as const;

function coursePath(courseId: string): string {
  return `/api/learning/catalog/${encodeURIComponent(courseId)}`;
}

function assignmentSummary(data: unknown): Record<string, unknown> {
  const parsed = z.object({ created: z.array(z.unknown()), skippedPersonIds: z.array(z.unknown()) }).safeParse(data);
  return parsed.success ? { created: parsed.data.created.length, alreadyAssigned: parsed.data.skippedPersonIds.length } : {};
}

@Injectable()
export class CatalogActions {
  constructor(private readonly runner: ActionRunner, @Inject(CLOCK) private readonly clock: Clock) {}

  listPaths(session: InvestigationSession, input: { query?: string; personId?: string; page?: number }): Promise<ToolResult> {
    return this.runner.run(session, 'list_learning_paths', async (token) => {
      const params = new URLSearchParams({ page: String(input.page ?? 0), size: '5' });
      if (input.query) params.set('q', input.query);
      if (input.personId) params.set('personId', input.personId);
      const result = await this.runner.read('/api/learning/paths/catalogue?' + params, token);
      if (result.outcome !== 'success') return { outcome: result.outcome, payload: { error: 'Learning paths unavailable', status: result.status }, count: 0 };
      const parsed = pathPage.safeParse(result.data);
      if (!parsed.success) return rejected('Invalid path catalogue response');
      return { outcome: 'success', payload: parsed.data, count: parsed.data.items.length };
    });
  }

  createPath(session: InvestigationSession, input: NewPathInput): Promise<ToolResult> {
    return this.runner.run(session, 'create_path', async (token) => {
      const title = input.title.trim();
      const modules = input.modules.map(({ courseId, mandatory }) => ({ courseId, mandatory }));
      if (!title || title.length > 160) return rejected('Provide a title of up to 160 characters');
      if (modules.length > 100 || !modules.some((item) => item.mandatory)) return rejected('Choose up to 100 modules including at least one mandatory course');
      const ids = modules.map((item) => item.courseId);
      if (new Set(ids).size !== ids.length || !ids.every((id) => COURSE_ID_PATTERN.test(id))) return rejected('Provide distinct valid course IDs');
      const body = { title, modules };
      return this.runner.send(session, 'create_path', title, {
        path: '/api/learning/paths', token, body,
        idempotencyKey: this.runner.idempotencyKey(session, 'create_path', 'catalogue', JSON.stringify(body)),
      }, { summary: fieldsOf(['pathId', 'title', 'revision', 'available']) });
    });
  }

  assignPath(session: InvestigationSession, input: PathAssignmentInput): Promise<ToolResult> {
    return this.runner.run(session, 'assign_path', async (token) => {
      if (!/^[A-Za-z0-9_-]+$/.test(input.pathId)) return rejected('The learning path id is not valid');
      if ((input.targetDate === undefined) === (input.daysFromToday === undefined)) return rejected('Provide exactly one deadline');
      let targetDate = input.targetDate;
      if (input.daysFromToday !== undefined) {
        const date = new Date(this.clock.now());
        date.setUTCDate(date.getUTCDate() + input.daysFromToday);
        targetDate = date.toISOString().slice(0, 10);
      }
      return this.runner.send(session, 'assign_path', input.pathId, {
        path: '/api/learning/paths/' + encodeURIComponent(input.pathId) + '/assignments',
        token, body: { personId: input.personId, targetDate, revision: input.revision },
      }, { summary: fieldsOf(['created', 'personId', 'targetDate']) });
    });
  }

  createCourse(session: InvestigationSession, input: NewCourseInput): Promise<ToolResult> {
    return this.runner.run(session, 'create_course', async (token) => {
      if (!COURSE_ID_PATTERN.test(input.courseId)) return rejected('The course id is not valid');
      return this.runner.send(session, 'create_course', input.courseId, { path: '/api/learning/catalog', token, body: input }, { summary: fieldsOf(['id', 'version']) });
    });
  }

  updateCourse(session: InvestigationSession, input: CourseUpdateInput): Promise<ToolResult> {
    return this.runner.run(session, 'update_course', async (token) => {
      if (!COURSE_ID_PATTERN.test(input.courseId)) return rejected('The course id is not valid');
      const changed = CHANGE_KEYS.filter((key) => input[key] !== undefined);
      if (changed.length === 0) return rejected('Name at least one field of the course to change');
      const current = await this.runner.read(coursePath(input.courseId), token);
      if (current.outcome !== 'success') return this.runner.refused('update_course', current);
      const course = courseView.parse(current.data);
      const body = {
        title: input.title ?? course.title,
        provider: input.provider ?? course.provider ?? null,
        providerContentId: course.providerContentId ?? null,
        category: input.category ?? course.category ?? null,
        durationHours: input.durationHours ?? course.durationHours ?? null,
        costEur: input.costEur ?? course.costEur,
        active: input.active ?? course.active,
        externalUrl: input.externalUrl ?? course.url ?? null,
        description: input.description ?? course.description ?? null,
        expectedVersion: course.version,
      };
      return this.runner.send(session, 'update_course', input.courseId, { path: coursePath(input.courseId), token, body }, {
        method: 'PUT',
        summary: (data) => ({ changed, ...fieldsOf(['version'])(data) }),
      });
    });
  }

  deactivateCourse(session: InvestigationSession, courseId: string): Promise<ToolResult> {
    return this.runner.run(session, 'deactivate_course', async (token) => {
      if (!COURSE_ID_PATTERN.test(courseId)) return rejected('The course id is not valid');
      return this.runner.send(session, 'deactivate_course', courseId, { path: `${coursePath(courseId)}/deactivate`, token, body: {} }, { summary: fieldsOf(['active']) });
    });
  }

  assignCourse(session: InvestigationSession, input: AssignmentInput): Promise<ToolResult> {
    return this.runner.run(session, 'assign_course', async (token) => {
      if (!COURSE_ID_PATTERN.test(input.courseId)) return rejected('The course id is not valid');
      if (input.type === 'MANDATORY' && input.targetDate === undefined) return rejected('A mandatory assignment needs the target date the person gave');
      return this.runner.send(session, 'assign_course', input.courseId, {
        path: '/api/learning/assignments/bulk',
        token,
        body: { courseId: input.courseId, personIds: input.personIds, type: input.type, targetDate: input.targetDate ?? null },
      }, { summary: assignmentSummary });
    });
  }
}
