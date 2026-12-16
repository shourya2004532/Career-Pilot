import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { type AuthUser, CurrentUser } from '../common/request-context.js';
import { uuid } from '../common/schemas.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { type ProfileDto, profileSchema, type Section, sectionSchema, sectionSchemas } from './profile.dto.js';
import { ProfilesService } from './profiles.service.js';

const sectionPipe = new ZodPipe(sectionSchema);
const idPipe = new ZodPipe(uuid);

@Controller('profile')
export class ProfilesController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get()
  async get(@CurrentUser() user: AuthUser) {
    const profile = await this.profiles.get(user.id);
    return { ...profile, completeness: this.profiles.completeness(profile) };
  }

  @Patch()
  async update(@CurrentUser() user: AuthUser, @Body(new ZodPipe(profileSchema)) dto: ProfileDto) {
    const profile = await this.profiles.update(user.id, dto);
    return { ...profile, completeness: this.profiles.completeness(profile) };
  }

  @Post(':section')
  add(@CurrentUser() user: AuthUser, @Param('section', sectionPipe) section: Section, @Body() body: unknown) {
    return this.profiles.addItem(user.id, section, new ZodPipe(sectionSchemas[section]).transform(body));
  }

  @Patch(':section/:id')
  edit(
    @CurrentUser() user: AuthUser,
    @Param('section', sectionPipe) section: Section,
    @Param('id', idPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.profiles.updateItem(user.id, section, id, new ZodPipe(sectionSchemas[section]).transform(body));
  }

  @Delete(':section/:id')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('section', sectionPipe) section: Section, @Param('id', idPipe) id: string) {
    return this.profiles.removeItem(user.id, section, id);
  }
}
