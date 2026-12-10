import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../db';
import { Team } from './team';

export class Player extends Model {}

Player.init(
  {
    nickName: DataTypes.STRING,
    rating: { type: DataTypes.INTEGER, defaultValue: 100 },
  },
  {
    sequelize,
    modelName: 'Player',
    paranoid: true,
    indexes: [{ fields: ['nickName'], name: 'player_nick' }],
  },
);

Player.belongsTo(Team, { onDelete: 'CASCADE' });
Team.hasMany(Player);
