import { Entity, PrimaryColumn } from 'typeorm';

@Entity('spec_only')
export class SpecOnly {
  @PrimaryColumn()
  id!: number;
}
