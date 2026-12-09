module example.com/acme/service

go 1.22

require (
	github.com/go-chi/chi/v5 v5.0.12
	golang.org/x/sync v0.7.0
	github.com/stretchr/testify v1.9.0 // indirect
)

require gopkg.in/yaml.v3 v3.0.1 // indirect

replace golang.org/x/sync => ../forks/sync

exclude github.com/go-chi/chi/v5 v5.0.11
