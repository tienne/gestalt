export interface CatsRepo {
  all(): string[];
}

export function createCatsRepo(db: unknown): CatsRepo {
  return { all: () => (db ? [] : []) };
}
