import { Module } from '@nestjs/common';
import { DB_CONNECTION } from '../database/database.constants';
import { CatsController } from './cats.controller';
import { createCatsRepo } from './cats.repo';
import { CatsService } from './cats.service';

@Module({
  controllers: [CatsController],
  providers: [
    CatsService,
    { provide: 'CATS_REPO', useFactory: createCatsRepo, inject: [DB_CONNECTION] },
    { provide: 'LEGACY_CATS', useExisting: CatsService },
  ],
  exports: [CatsService],
})
export class CatsModule {}
