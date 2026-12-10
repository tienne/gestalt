import { Controller, Get, Inject } from '@nestjs/common';
import { AuthService } from './auth/auth.service';

@Controller()
export class AppController {
  @Inject(AuthService)
  private readonly auth!: AuthService;

  @Get()
  hello(): string {
    return this.auth.whoami();
  }
}
