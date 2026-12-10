import { forwardRef, Module } from '@nestjs/common';
import { CatsModule } from '../cats/cats.module';
import { AuthService } from './auth.service';
import { extraProviders } from './extra';

@Module({
  imports: [forwardRef(() => CatsModule)],
  providers: [AuthService, ...extraProviders],
  exports: [AuthService],
})
export class AuthModule {}
