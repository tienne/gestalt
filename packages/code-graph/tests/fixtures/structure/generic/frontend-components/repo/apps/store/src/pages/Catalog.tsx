import { Link } from 'react-router-dom';
import * as UI from '../ui';
import { Tabs } from '../ui/Tabs';
import { Badge } from '@store/kit';

function Row({ name }: { name: string }) {
  return (
    <li>
      <UI.Card title={name} />
      <Badge label="new" />
    </li>
  );
}

export default function ({ items }: { items: string[] }) {
  return (
    <section>
      <Tabs />
      <Tabs.Panel />
      <ul>
        {items.map((name) => (
          <Row key={name} name={name} />
        ))}
      </ul>
      <Link to="/cart">cart</Link>
    </section>
  );
}
