// Package acme 루트 패키지
package acme

import "fmt"

// Version 은 밖에 보인다
const Version = "1.2.0"

const (
	ModeRead  Mode = iota
	ModeWrite
	modeHidden
)

var (
	DefaultTimeout = 30
	debug          = false
)

// Mode 는 열거형
type Mode int

func Greet(name string) string {
	return fmt.Sprintf("hello %s", name)
}

func helper() {}
