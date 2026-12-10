export interface RequestOptions {
  path: string;
  retries?: number;
}

export class ApiClient {
  constructor(readonly baseUrl: string) {}

  request(options: RequestOptions): Promise<unknown> {
    return fetch(`${this.baseUrl}${options.path}`);
  }
}
