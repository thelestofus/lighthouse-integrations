import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

const filled = (max: number) => z.string().trim().min(1).max(max);

const CoverCourseSchema = z.object({
  title: filled(300),
  provider: filled(100),
  description: filled(4000),
  category: z.string().trim().max(100).nullish(),
  durationHours: z.number().min(0).nullish(),
});

const CoverRequestSchema = z.object({ course: CoverCourseSchema });

export type CoverCourse = z.infer<typeof CoverCourseSchema>;

export function parseCoverRequest(body: unknown): CoverCourse {
  const parsed = CoverRequestSchema.safeParse(body);
  if (!parsed.success) throw new BadRequestException('course must have a title, provider and description within their limits');
  return parsed.data.course;
}
