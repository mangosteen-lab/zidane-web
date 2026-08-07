.PHONY: install dev build typecheck preview clean

install:
	npm install

# The wrapper mirrors vite's output to logs/web.log, rotated at 50MB x 5 files, the same
# shape the backend and the agent use. `npm run dev` still runs vite bare.
dev:
	node scripts/with-logfile.mjs ./node_modules/.bin/vite

build:
	npm run build

typecheck:
	npx tsc --noEmit -p tsconfig.json

check: typecheck build

preview:
	node scripts/with-logfile.mjs ./node_modules/.bin/vite preview

clean:
	rm -rf dist node_modules .vite logs
