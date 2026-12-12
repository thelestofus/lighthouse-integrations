import { Injectable } from '@nestjs/common';
import { z } from 'zod';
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
  constructor(private readonly runner: ActionRunner) {}

  createCourse(session: InvestigationSession, input: NewCourseInput): Promise<ToolResult> {
    return this.runner.run(session, 'create_course', async (token) => {
      if (!COURSE_ID_PATTERN.test(input.courseId)) return rejected('The course id is not valid');
      return this.runner.send('create_course', input.courseId, { path: '/api/learning/catalog', token, body: input }, { summary: fieldsOf(['id', 'version']) });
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
      return this.runner.send('update_course', input.courseId, { path: coursePath(input.courseId), token, body }, {
        method: 'PUT',
        summary: (data) => ({ changed, ...fieldsOf(['version'])(data) }),
      });
    });
  }

  deactivateCourse(session: InvestigationSession, courseId: string): Promise<ToolResult> {
    return this.runner.run(session, 'deactivate_course', async (token) => {
      if (!COURSE_ID_PATTERN.test(courseId)) return rejected('The course id is not valid');
      return this.runner.send('deactivate_course', courseId, { path: `${coursePath(courseId)}/deactivate`, token, body: {} }, { summary: fieldsOf(['active']) });
    });
  }

  assignCourse(session: InvestigationSession, input: AssignmentInput): Promise<ToolResult> {
    return this.runner.run(session, 'assign_course', async (token) => {
      if (!COURSE_ID_PATTERN.test(input.courseId)) return rejected('The course id is not valid');
      if (input.type === 'MANDATORY' && input.targetDate === undefined) return rejected('A mandatory assignment needs the target date the person gave');
      return this.runner.send('assign_course', input.courseId, {
        path: '/api/learning/assignments/bulk',
        token,
        body: { courseId: input.courseId, personIds: input.personIds, type: input.type, targetDate: input.targetDate ?? null },
      }, { summary: assignmentSummary });
    });
  }
}
