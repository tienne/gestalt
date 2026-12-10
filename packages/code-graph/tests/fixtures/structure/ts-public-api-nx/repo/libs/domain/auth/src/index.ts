export type { RequestOptions } from '@acme/api-client';

export interface Session {
  userId: string;
  expiresAt?: number;
}

export function login(userId: string): Session {
  return { userId };
}
