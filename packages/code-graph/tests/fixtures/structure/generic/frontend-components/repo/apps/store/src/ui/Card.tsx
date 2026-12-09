import { memo } from 'react';

function CardImpl({ title }: { title: string }) {
  return <div>{title}</div>;
}

export default memo(CardImpl);
