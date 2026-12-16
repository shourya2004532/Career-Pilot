import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { type AuthUser, CurrentUser } from '../common/request-context.js';
import { uuid } from '../common/schemas.js';
import { ZodPipe } from '../common/zod.pipe.js';
import {
  type AutomationModeDto, automationModeSchema, type HostPermissionDto, hostPermissionSchema, type PreferencesDto, preferencesSchema,
  type SavedAnswerDto, savedAnswerSchema,
} from './preferences.dto.js';
import { PreferencesService } from './preferences.service.js';

const idPipe = new ZodPipe(uuid);

@Controller('preferences')
export class PreferencesController {
  constructor(private readonly preferences: PreferencesService) {}

  @Get()
  get(@CurrentUser() user: AuthUser) {
    return this.preferences.get(user.id);
  }

  @Patch()
  update(@CurrentUser() user: AuthUser, @Body(new ZodPipe(preferencesSchema)) dto: PreferencesDto) {
    return this.preferences.update(user.id, dto);
  }

  @Put('automation-mode')
  setMode(@CurrentUser() user: AuthUser, @Body(new ZodPipe(automationModeSchema)) dto: AutomationModeDto) {
    return this.preferences.setAutomationMode(user.id, dto);
  }

  @Get('hosts')
  hosts(@CurrentUser() user: AuthUser) {
    return this.preferences.listHosts(user.id);
  }

  @Post('hosts')
  allowHost(@CurrentUser() user: AuthUser, @Body(new ZodPipe(hostPermissionSchema)) dto: HostPermissionDto) {
    return this.preferences.allowHost(user.id, dto);
  }

  @Delete('hosts/:id')
  @HttpCode(204)
  removeHost(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.preferences.removeHost(user.id, id);
  }

  @Get('answers')
  answers(@CurrentUser() user: AuthUser) {
    return this.preferences.listAnswers(user.id);
  }

  @Post('answers')
  saveAnswer(@CurrentUser() user: AuthUser, @Body(new ZodPipe(savedAnswerSchema)) dto: SavedAnswerDto) {
    return this.preferences.saveAnswer(user.id, dto);
  }

  @Delete('answers/:id')
  @HttpCode(204)
  removeAnswer(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.preferences.removeAnswer(user.id, id);
  }
}
