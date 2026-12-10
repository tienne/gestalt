package store

import "context"

type Store[T any] struct {
	Name  string `json:"name"`
	items []T
	Backend
}

type Backend interface {
	Load(ctx context.Context, key string) ([]byte, error)
	flush() error
}

type (
	Key    string
	cursor int
)

func New[T any](name string) *Store[T] {
	return &Store[T]{Name: name}
}

func (s *Store[T]) Get(key Key) (T, bool) {
	var zero T
	return zero, false
}

func (s *Store[T]) reset() {}
