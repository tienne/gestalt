import { ViewColumn, ViewEntity } from 'typeorm';

@ViewEntity({
  name: 'user_stats',
  expression: 'SELECT author_id, count(*) FROM blog_post GROUP BY 1',
})
export class UserStats {
  @ViewColumn()
  userId!: number;

  @ViewColumn({ name: 'post_count' })
  posts!: number;
}
