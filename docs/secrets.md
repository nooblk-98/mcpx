# Secrets

mcpx keeps upstream credentials out of client config files. The active backend is `secrets.backend` in `config.json`: `file` (the default) or `keychain`. The CLI and the desktop app share that setting.

`MCPX_SECRET_<name>` overrides the stored value for that name on every backend, and it is applied before the store is read. That covers CI and other headless sessions, and it still works when the keychain cannot be unlocked.

## Encrypted file (default)

`secrets.json` and `secrets.key` live in the data directory (`~/.local/share/mcpx` unless `MCPX_DATA_HOME` or `XDG_DATA_HOME` is set). Node's built-in `crypto` encrypts the file with AES-256-GCM, so there is no native dependency and no system prompt. The encryption key sits on disk beside the ciphertext: any program running as your user can read both files and decrypt the secrets.

## OS keychain (opt-in)

```bash
mcpx secret backend                 # print the active backend and the tradeoff
mcpx secret backend keychain        # opt in and migrate stored secrets
mcpx secret backend file            # move secrets back to the encrypted file
```

Running the command for the backend that is already active changes nothing.

**Platforms.** macOS uses the login Keychain through the built-in `security` command. Linux uses libsecret through `secret-tool`. Install `libsecret-tools` (Debian/Ubuntu) or `libsecret` (Fedora). If that command is missing, the switch fails and the active backend is left unchanged. Windows and every other platform reject `keychain`. Opting in fails and the file backend stays active. A config that is already set to `keychain` cannot be read or switched there; switch back to `file` on macOS or Linux first. `MCPX_SECRET_<name>` still supplies a value without reading the keychain. The desktop Settings toggle calls the same switch; a failed change reverts the toggle and shows the error.

**What is stored.** One item holds the whole secret map. In Keychain Access it is labeled `mcpx secrets` (service `com.nooblk98.mcpx`, account `secrets`). Linux uses the same service and account. Values are written on the tool's standard input, not as process arguments, so other processes cannot see them in the process list. On macOS that write is `security -i`. One interactive command is at most 4094 bytes. A larger vault is split across `secrets.1`, `secrets.2`, and so on (at most 256 items) and joined again on read; the `secrets` item then records only how many pieces to join. A vault that still does not fit is rejected. Linux stores a single item and does not split it. An older single-item macOS entry still reads.

**Fork migration.** The keychain service was renamed from `com.kwonye.mcpx` when this fork took over. Reads try `com.nooblk98.mcpx` first, then the pre-fork service, so secrets created before the rename keep working. The next keychain write (for example adding or removing a secret) stores the vault under `com.nooblk98.mcpx` and clears the pre-fork item. Switching the backend to `file` or clearing the keychain also removes both services. To delete the pre-upgrade copy immediately, remove the `com.kwonye.mcpx` item in Keychain Access, or run `secret-tool clear service com.kwonye.mcpx account secrets` on Linux, after confirming `mcpx secret ls` shows the expected names.

**Switching.** The copy you are leaving is merged onto the destination. A name that exists only on the destination is kept. The same name in both stores keeps the value from the source. mcpx reads the new copy back before it records `secrets.backend`, then deletes the previous copy (`secrets.json` and `secrets.key`, or the keychain items). If the write or the read-back fails, the active backend and the source copy stay as they were, and the previous destination copy is restored. If the new backend is already recorded but the old copy cannot be deleted, the command fails and says so; both copies still exist until that delete succeeds.

**Prompts and failures.** The operating system protects the item and may prompt for access. A locked session or a missing secret service cannot unlock it. The process that is reading or writing the keychain waits while that prompt is open. A command that changes secrets waits up to two minutes if another change still holds that prompt, then reports a timeout. An unreadable file vault or keychain payload is not overwritten. Restore the matching `secrets.key`, or the previous keychain item, before retrying.

`mcpx secret ls` prints `backend: file` or `backend: keychain` and the secret names, not the values. `mcpx auth status` prints `Secret backend: …`; `--json` includes `secretBackend`. `mcpx doctor` reports `secrets_store` as `keychain` or `file (<path>)`.
