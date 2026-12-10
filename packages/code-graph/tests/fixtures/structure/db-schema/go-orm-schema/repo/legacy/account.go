package legacy

type Base struct {
	Id      int64 `xorm:"pk autoincr"`
	Created int64 `xorm:"created"`
}

type AccountInfo struct {
	Base     `xorm:"extends"`
	UserName string `xorm:"'user_name' VARCHAR(64) notnull unique"`
	OwnerID  int64  `xorm:"index"`
	Status   int    `xorm:"default 1"`
}
