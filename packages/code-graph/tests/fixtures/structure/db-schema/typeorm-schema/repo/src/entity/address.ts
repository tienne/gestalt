import { Column } from 'typeorm';

export class Address {
  @Column()
  street!: string;

  @Column({ nullable: true })
  city?: string;
}
