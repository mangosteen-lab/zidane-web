.PHONY: install dev build typecheck preview clean

install:
	npm install

dev:
	npm run dev

build:
	npm run build

typecheck:
	npx tsc --noEmit -p tsconfig.json

check: typecheck build

preview:
	npm run preview

clean:
	rm -rf dist node_modules .vite
