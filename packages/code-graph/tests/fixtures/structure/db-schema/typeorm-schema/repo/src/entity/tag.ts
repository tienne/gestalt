import { Column, Entity, Index, PrimaryColumn, Unique } from 'typeorm';

@Entity()
@Unique(['label', 'slug'])
export class Tag {
  @PrimaryColumn()
  slug!: string;

  @Index('tag_label_idx')
  @Column()
  label!: string;
}
