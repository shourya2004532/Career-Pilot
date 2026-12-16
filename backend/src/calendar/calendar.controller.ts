import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { type AuthUser, CurrentUser } from '../common/request-context.js';
import { uuid } from '../common/schemas.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CalendarService, type CreateEventDto, createEventSchema, rangeSchema, type UpdateEventDto, updateEventSchema } from './calendar.service.js';

const idPipe = new ZodPipe(uuid);

@Controller('calendar/events')
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query(new ZodPipe(rangeSchema)) q: z.infer<typeof rangeSchema>) {
    return this.calendar.list(user.id, q);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body(new ZodPipe(createEventSchema)) dto: CreateEventDto) {
    return this.calendar.create(user.id, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.calendar.get(user.id, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string, @Body(new ZodPipe(updateEventSchema)) dto: UpdateEventDto) {
    return this.calendar.update(user.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.calendar.remove(user.id, id);
  }
}
