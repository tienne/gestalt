import { add } from '@acme/lib';

export async function startApp(port: number): Promise<void> {
  add(port, 1);
}
