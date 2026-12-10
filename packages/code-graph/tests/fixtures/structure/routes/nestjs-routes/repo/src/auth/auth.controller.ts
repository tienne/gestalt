import { Controller, Post, Body } from '@nestjs/common';

@Controller({ path: 'auth', version: '1' })
export class AuthController {
  @Post('login')
  login(@Body() body: LoginDto) {
    return body;
  }
}
