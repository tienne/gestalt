/* global module */
'use strict';

module.exports = (sequelize, DataTypes) => {
  const Match = sequelize.define(
    'Match',
    {
      homeTeamId: {
        type: DataTypes.INTEGER,
        references: { model: 'teams', key: 'id' },
        onDelete: 'RESTRICT',
      },
      playedOn: DataTypes.DATEONLY,
    },
    { underscored: false, timestamps: false, freezeTableName: true },
  );
  Match.associate = (models) => {
    Match.belongsToMany(models.Player, { through: 'MatchPlayers' });
  };
  return Match;
};
