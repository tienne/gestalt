import type { CatsService } from '../cats/cats.service';

export abstract class BaseService {
  constructor(protected readonly cats: CatsService) {}
}
