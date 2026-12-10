import { DataTypes } from 'sequelize';
import { sequelize } from '../db';

export const Team = sequelize.define(
  'Team',
  {
    name: { type: DataTypes.STRING(80), allowNull: false, unique: true },
    foundedYear: DataTypes.INTEGER,
  },
  { tableName: 'teams' },
);
