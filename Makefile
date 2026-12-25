# The commands of the development environment. README.md explains them.
.PHONY: up logs sh down reset

port-of = $(shell sed -n "s/^$(1)=[^0-9]*\([0-9]*\).*/\1/p" .env)
PORT ?= $(call port-of,PORT)
DASHBOARD_PORT ?= $(call port-of,DASHBOARD_PORT)
MEDIA_PORT ?= $(call port-of,MEDIA_PORT)

# The dashboard is in another repository. If it is missing on this machine, "make up" leaves it out. The
# other commands always count on it: "make down" has to stop it even if its folder is not there any more.
dashboard := $(wildcard ../cloud-asset-s3-frontend)
export COMPOSE_PROFILES = dashboard
up: COMPOSE_PROFILES = $(if $(dashboard),dashboard)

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
define check-port
	@if [ "$$(docker compose port $(1) 2> /dev/null)" != "127.0.0.1:$($(2))" ] && \
	    nc -z localhost $($(2)) 2> /dev/null; then \
		echo "Port $($(2)) is already in use. Close what is using it, or change $(2) in .env" >&2; \
		exit 1; \
	fi
endef

up: .env
	$(call check-port,api 3000,PORT)
	$(call check-port,gate 8787,MEDIA_PORT)
	$(if $(dashboard),$(call check-port,nginx 80,DASHBOARD_PORT))
	@# On Linux, if Docker creates them, only root can write in them.
	@mkdir -p node_modules gate/node_modules $(if $(dashboard),$(dashboard)/node_modules $(dashboard)/.next)
	docker compose up --build --wait
	@echo "The API answers at http://localhost:$(PORT)/api/v1"
	@echo "The delivery gate answers at http://media.localhost:$(MEDIA_PORT)"
ifneq ($(dashboard),)
	@echo "The dashboard answers at http://admin.localhost$(if $(filter-out 80,$(DASHBOARD_PORT)),:$(DASHBOARD_PORT))"
else
	@echo "The dashboard is missing: clone cloud-asset-s3-frontend next to this folder, and run it again"
endif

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
