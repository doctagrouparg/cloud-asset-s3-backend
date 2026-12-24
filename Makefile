# The commands of the development environment. README.md explains them.
.PHONY: up logs sh down reset

PORT ?= $(shell sed -n "s/^PORT=[^0-9]*\([0-9]*\).*/\1/p" .env)

# Docker adds the time of each build to the image. With it, "make up" would find a new one every
# time, and start everything again.
export BUILDX_NO_DEFAULT_ATTESTATIONS = 1

# What comes after "logs" or "sh" is a service, not another command: make logs api
ifneq ($(filter logs sh,$(firstword $(MAKECMDGOALS))),)
services := $(wordlist 2,$(words $(MAKECMDGOALS)),$(MAKECMDGOALS))
.PHONY: $(services)
$(services): ; @:
endif

# Docker for Mac does not always notice that a port is in use, and the other program answers.
up: .env
	@if [ "$$(docker compose port api 3000 2> /dev/null)" != "127.0.0.1:$(PORT)" ] && \
	    nc -z localhost $(PORT) 2> /dev/null; then \
		echo "Port $(PORT) is already in use. Close what is using it, or change PORT in .env" >&2; \
		exit 1; \
	fi
	@mkdir -p node_modules # On Linux, if Docker creates it, only root can write in it.
	docker compose up --build --wait
	@echo "The API answers at http://localhost:$(PORT)/api/v1"

logs: .env
	docker compose logs --follow $(services)

sh: .env
	docker compose exec $(or $(services),api) sh

down: .env
	docker compose down

reset: .env
	docker compose down --volumes

.env:
	@echo "There is no .env file. Create it with: cp .env.example .env" >&2
	@exit 1
