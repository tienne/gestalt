import { Button } from '@acme/ui';
import { login } from '@acme/domain/auth';

export const start = () => login(Button.name);
