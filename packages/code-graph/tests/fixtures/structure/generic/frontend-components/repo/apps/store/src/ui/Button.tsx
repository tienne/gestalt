import { forwardRef } from 'react';

export const Button = forwardRef<HTMLButtonElement, { children: string }>((props, ref) => (
  <button ref={ref}>{props.children}</button>
));
