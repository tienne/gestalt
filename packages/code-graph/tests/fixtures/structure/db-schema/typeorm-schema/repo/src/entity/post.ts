import {
  Column,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  JoinTable,
  ManyToMany,
  ManyToOne,
  OneToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Tag } from './tag';
import { User } from './user';

@Entity()
@Index('post_author_published', ['authorId', 'publishedAt'])
export class BlogPost {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column('text')
  body!: string;

  @Column({ type: 'timestamp', nullable: true })
  publishedAt?: Date;

  @ManyToOne(() => User, (user) => user.posts, { onDelete: 'CASCADE', nullable: false })
  author!: User;

  @Column()
  authorId!: number;

  @OneToOne(() => User)
  @JoinColumn({ name: 'editor_id' })
  editor?: User;

  @OneToOne(() => User)
  reviewer?: User;

  @ManyToMany(() => Tag)
  @JoinTable()
  tags!: Tag[];

  @DeleteDateColumn()
  deletedAt?: Date;
}
