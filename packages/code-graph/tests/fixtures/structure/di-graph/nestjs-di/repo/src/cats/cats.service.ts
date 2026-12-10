import { Inject, Injectable, Logger, Optional, Scope } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CatsRepo } from './cats.repo';

@Injectable({ scope: Scope.REQUEST })
export class CatsService {
  constructor(
    @Inject('CATS_REPO') private readonly repo: CatsRepo,
    private readonly config: ConfigService,
    @Optional() private readonly logger?: Logger,
  ) {}

  all(): string[] {
    this.logger?.log(String(this.config.get('cats')));
    return this.repo.all();
  }
}
