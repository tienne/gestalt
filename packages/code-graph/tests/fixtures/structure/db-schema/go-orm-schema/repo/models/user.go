package models

import (
	"time"

	"gorm.io/gorm"
)

type User struct {
	gorm.Model
	Email    string `gorm:"uniqueIndex;not null"`
	Name     string `gorm:"type:varchar(100)"`
	Nickname *string
	internal string
	Orders   []Order
}

type Order struct {
	ID        uint `gorm:"primaryKey"`
	UserID    uint
	User      User
	Amount    int64     `gorm:"default:0;index"`
	PlacedAt  time.Time `gorm:"column:placed_on"`
	Ignored   string    `gorm:"-"`
}

type AuditLog struct {
	ID      uint
	Message string
}

func (AuditLog) TableName() string { return "audit_trail" }
