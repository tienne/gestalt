import { Global, Module } from '@nestjs/common';
import { Pool } from 'pg';
import { DB_CONNECTION } from './database.constants';

@Global()
@Module({
  providers: [{ provide: DB_CONNECTION, useValue: new Pool() }],
  exports: [DB_CONNECTION],
})
export class DatabaseModule {}
