# Pitter's SQLite storage

The server opens a single `pitter.db` in the user data folder. Hosts, devices and settings are managed in `hosts.ts`, `devices.ts` and `settings.ts`. Other features use the dedicated tables registered in `repositories.ts`. Lists are read in `created_at` and `id` order, as before.

## Changing the schema

- In `migrations.ts`, keep the order and content of released steps and add new functions at the end of `migrations`. SQLite's `PRAGMA user_version` is the number of the last step that succeeded.
- Version 0 is an empty DB or an existing `docs`-based DB. Version 1 moves 16 kinds of documents into dedicated tables. It keeps each document's original JSON and exposes ticket numbers, assignees and so on as generated columns. If documents of unknown kinds remain, `docs` is preserved.
- A DB newer than the version the app supports is not opened. If an error occurs during migration, the schema, data and version are restored together. To go back to an older app after a successful migration, use a backup from before the migration. Older apps cannot read the separated tables.
- Tests for a new step include starting from the previous version, running again, and retrying after a failure. Do not point the test path at a real user DB.

## Saving several changes together

Run writes on the same connection synchronously inside `store.transaction`. Do not nest transactions or wait for network responses. When several services are involved, as in deleting a member, the calling service opens the transaction and synchronous listeners use the same connection. Notifications to the screen and in-memory updates happen after the commit. When changed state must be read inside the transaction, pass a function that restores the arrays on failure as the second argument.
