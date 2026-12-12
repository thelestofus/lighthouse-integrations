import { Controller, Get, UseGuards } from '@nestjs/common';
import { ServiceAuthGuard } from '../platform/auth/internal-auth.guard.js';
import { PROMPT_SECTIONS, type PromptSection } from './prompts/prompt-sections.js';

@Controller('internal/ai/prompt-sections')
@UseGuards(ServiceAuthGuard)
export class PromptSectionsController {
  @Get()
  list(): readonly PromptSection[] {
    return PROMPT_SECTIONS;
  }
}
