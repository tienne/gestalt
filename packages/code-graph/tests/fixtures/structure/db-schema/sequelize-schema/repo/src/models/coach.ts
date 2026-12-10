import {
  AllowNull,
  BelongsTo,
  Column,
  CreatedAt,
  DataType,
  ForeignKey,
  HasMany,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';
import { Team } from './team';

@Table({ tableName: 'coaches', updatedAt: false })
export class Coach extends Model {
  @PrimaryKey
  @Column(DataType.UUID)
  id!: string;

  @AllowNull(false)
  @Column
  fullName!: string;

  @ForeignKey(() => Team)
  @Column
  teamId!: number;

  @BelongsTo(() => Team)
  team!: unknown;

  @CreatedAt
  hiredAt!: Date;

  @HasMany(() => Drill)
  drills!: Drill[];
}

@Table
export class Drill extends Model {
  @Column
  title!: string;

  @Column({ type: DataType.INTEGER, field: 'mins' })
  minutes!: number;
}
