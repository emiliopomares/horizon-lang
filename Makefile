# Horizon Language Compiler Makefile

.PHONY: all build install test test-distributed clean help

all: build

# Install dependencies and generate the parser
build:
	@echo "Installing dependencies..."
	npm install
	@echo "Generating ANTLR4 parser..."
	npm run antlr

# Link the 'hc' and 'hzc' commands globally
install: build
	@echo "Installing compiler globally..."
	npm install -g .

# Run core unit tests
test:
	npm test

# Run multi-node distributed tests
test-distributed:
	npm run test:distributed

# Clean up generated parser files and binary artifacts
clean:
	@echo "Cleaning up..."
	rm -rf src/parser
	rm -rf node_modules
	rm -f out_server out_client async_test piping_test dynamic_piping void_test client server
	rm -f *.cpp

help:
	@echo "Horizon Language Build System"
	@echo ""
	@echo "Usage:"
	@echo "  make build            Install deps and generate parser"
	@echo "  make install          Install 'hc' command globally"
	@echo "  make test             Run standard unit tests"
	@echo "  make test-distributed Run automated multi-node tests"
	@echo "  make clean            Remove generated files"
