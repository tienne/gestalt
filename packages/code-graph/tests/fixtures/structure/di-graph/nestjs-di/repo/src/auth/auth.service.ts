import { Injectable } from '@nestjs/common';
import { BaseService } from './base';

@Injectable()
export class AuthService extends BaseService {
  whoami(): string {
    return this.cats.all().join(',');
  }
}
