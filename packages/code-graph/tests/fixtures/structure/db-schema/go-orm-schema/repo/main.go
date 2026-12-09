package main

import (
	"example.com/acme/legacy"
	m "example.com/acme/models"
	"gorm.io/gorm"
	"xorm.io/xorm"
)

func migrate(db *gorm.DB, engine *xorm.Engine) error {
	if err := db.AutoMigrate(&m.User{}, &m.Order{}, new(m.AuditLog)); err != nil {
		return err
	}
	return engine.Sync2(new(legacy.AccountInfo))
}
