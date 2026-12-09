import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { RolesGuard } from '../auth/roles.guard';
import { CreateCatDto } from './dto';

@Controller('cats')
@UseGuards(RolesGuard)
export class CatsController {
  constructor(private readonly cats: CatsService) {}

  @Post()
  @HttpCode(204)
  async create(@Body() dto: CreateCatDto): Promise<void> {
    this.cats.create(dto);
  }

  @Get()
  findAll(@Query('limit') limit?: number): Cat[] {
    return this.cats.findAll(limit);
  }

  // @Get('commented-out')
  @Get([':id', 'by-id/:id'])
  findOne(@Param('id') id: string) {
    return { id };
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    this.cats.remove(id);
  }

  private helper() {}
}
