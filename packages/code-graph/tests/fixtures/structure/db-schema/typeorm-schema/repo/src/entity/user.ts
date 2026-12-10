import { Column, Entity, Index, OneToMany, PrimaryGeneratedColumn } from 'typeorm';
import { Address } from './address';
import { Timestamped } from './base';
import { BlogPost } from './post';

@Entity('users')
export class User extends Timestamped {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index({ unique: true })
  @Column({ length: 120 })
  email!: string;

  @Column({ name: 'display_name', nullable: true, default: () => "'guest'" })
  displayName?: string;

  @Column(() => Address)
  home!: Address;

  @Column(() => Address, { prefix: 'work' })
  office!: Address;

  @OneToMany(() => BlogPost, (post) => post.author)
  posts!: BlogPost[];
}
