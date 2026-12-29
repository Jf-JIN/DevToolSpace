# Crypto Tools

[Chinese version](crypto-tools.zh-CN.md) · [Plugin documentation](README.en.md)

The independent plugin ID is `devtoolspace.crypto-tools`. Source lives in `plugins/crypto-tools/`. After building, load its `dist/` directory from the plugin manager or import its plugin package. It is not installed automatically and does not execute shell, SSH, or other backend commands.

## Features

| Page | Features |
| --- | --- |
| Digests and files | Digests of text, numeric values, hexadecimal, Base64, files, and folders |
| HMAC | Independent keys, algorithm and input/key encoding selection, hexadecimal, uppercase hexadecimal, or Base64 output |
| Argon2 | Argon2id, Argon2i, and Argon2d parameters, PHC string generation and verification |
| AES | New password-derived/raw-key GCM formats and legacy Python GCM/CBC formats |
| Random values | UUID v4 with or without hyphens, ULID, system random bytes, inclusive random integers, and batch generation |
| Time conversion | Local time, UTC, seconds/milliseconds timestamps, fractional seconds, and negative timestamps |
| Key templates | Save, update, restore, rename, and delete independent HMAC/AES key templates |

## Digests and HMAC

Digest algorithms include SHA-1, SHA-224, SHA-256, SHA-384, SHA-512, SHA3-224/256/384/512, MD5, RIPEMD-160, SM3, BLAKE2b-512, BLAKE3, xxHash64, xxHash128, and CRC32. Algorithm names can be entered manually, for example `sha256` or `SHA-256`. Unimplemented names are rejected explicitly rather than replaced with another algorithm.

HMAC supports SHA, SHA3, MD5, RIPEMD, SM3, and BLAKE2b. xxHash and CRC are checksums and do not have an HMAC option. The old Python software used a fixed default HMAC key; that key is not embedded in this plugin. Enter the same key and select SHA-256, UTF-8, and hexadecimal output to reproduce compatible results. Input is preserved exactly, including leading and trailing spaces.

### Input encoding

UTF-8 handles text, including treating `123` as three text characters. Hexadecimal and Base64 represent encoded binary data. `int32` and `int64` use signed integers and the selected big- or little-endian byte order; `float64` uses IEEE 754. Integers are handled with BigInt to avoid rounding 64-bit values through JavaScript floating-point numbers. Different encodings of the same numeric value generally produce different digests.

MD5, SHA-1, xxHash, and CRC are available for legacy compatibility or checksums. Use an appropriate HMAC or AEAD when authentication is required. The plugin integrates implemented algorithms only. It does not execute pasted algorithm code, guess passwords, or recover keys.

### Files and folders

Only content selected through the file picker is read, in chunks of at most 1 MiB, with calculations in a dedicated Worker. Cancellation terminates the Worker without waiting for the current calculation. File content does not pass through host RPC and is not uploaded to a server. A single operation supports at most 100000 files.

The folder digest is defined as follows:

1. Remove the selected outermost directory from the browser-provided `webkitRelativePath`, retaining subpaths with `/` separators.
2. Calculate each file's digest, including zero-byte files.
3. Sort paths using stable JavaScript string ordering: UTF-16 code-unit order, without locale-aware sorting, case folding, or Unicode normalization.
4. Produce compact UTF-8 JSON with this exact field order, followed by one LF character:

```json
{"format":"DevToolSpace-folder-hash-v1","algorithm":"SHA-256","files":[{"path":"sub/file.txt","size":3,"digest":"…"}]}
```

5. Hash that manifest with the same selected algorithm to obtain `overall`. The manifest always uses lowercase hexadecimal digests. Displayed per-file and overall results may use hexadecimal, uppercase hexadecimal, or Base64; changing display encoding does not alter the manifest. Output also includes the original manifest.

File selection order, the outermost directory name, modification times, permissions, and empty directories are excluded. Relative paths, file sizes, and content affect the digest. A directory containing only empty directories cannot be represented through the browser file picker. This is a specified plugin manifest digest, not a promise of matching folder hashes from tools using other rules.

## AES formats

### Password-derived format

The default new format is `DTS1.<Base64(JSON)>`: AES-256-GCM, a random 12-byte nonce, a random 16-byte salt, and PBKDF2-HMAC-SHA256 with 600000 iterations.

Metadata is authenticated as additional authenticated data (AAD). User-supplied AAD is public and stored with the ciphertext. Decryption reads the new format's parameters automatically and bounds imported iteration counts to avoid arbitrarily large computations. Incorrect keys or damaged GCM data cause decryption to fail.

### Raw-key format

Raw-key mode accepts 16-, 24-, or 32-byte hexadecimal or Base64 keys. It uses the same DTS1 envelope and authenticates algorithm metadata as well.

### Legacy compatibility formats

- Legacy GCM derives an AES-256 key with `SHA256(UTF8(keyText))` and outputs `Hex(nonce12 || ciphertext || tag16)`. Decryption accepts an optional `0x` prefix.
- Legacy CBC derives its key with `HMAC-SHA256(UTF8(keyText), UTF8("FixedSaltForDerivation_v1"))`, uses PKCS7 padding, and outputs `Base64(IV16 || ciphertext)`. This format exists for old data and does not provide GCM authentication.

Select the appropriate mode to distinguish the new password-derived format from legacy formats and avoid interpreting ciphertext incorrectly.

## Argon2

Defaults are Argon2id v19, 65536 KiB of memory, 3 iterations, parallelism 4, a random 16-byte salt, and a 32-byte output. These are compatible with common defaults of the old Python `PasswordHasher()`. A custom hexadecimal salt is also supported. Verification reads parameters directly from the PHC string.

Resource limits are 262144 KiB of memory, 1–20 iterations, parallelism 1–16, 4–128 output bytes, and an 8–64-byte salt. Out-of-range values are not silently changed. Expensive calculations can be canceled.

## Random values and time

Random generation uses only `crypto.getRandomValues` and fails if it is unavailable. UUID v4 and ULID use system random bytes. ULID includes the current millisecond time and is not monotonic. Random integers use rejection sampling, include both endpoints, and support ranges up to 256 bits. Each batch contains at most 1000 values and at most 1 MiB of random bytes.

Time conversion uses BigInt nanoseconds internally and preserves microseconds and nanoseconds supplied in the input. Now uses only the millisecond precision actually available from the browser. Repeated local times during daylight-saving transitions follow `Date` selection rules; nonexistent local times are rejected.

## Key templates and host secure storage

Key templates require a host supporting SDK 1.4 secure storage and the `storage.secrets` permission. Windows uses the system credential store, macOS uses Keychain, and Linux uses Secret Service, such as an unlocked GNOME Keyring, with a running user D-Bus session. Locked or unavailable services produce an error without falling back to plaintext. Browser preview does not provide persistent key templates.

Each plugin has a separate random 32-byte wrapping key stored in the system credential store. Actual template keys are encrypted with AES-256-GCM and written to `plugin-secrets/<plugin-id>.json` in the configuration directory; the plugin ID is authenticated. Ordinary `plugins.json` stores template names, purposes, algorithms, encodings, and recent selections, but no key values.

Moving the configuration directory moves the ciphertext. System credentials remain tied to the original user and device, so copying configuration to another computer does not automatically make it decryptable.

Only saving or updating a template persists a key. The most recently restored or saved HMAC and AES templates are restored on the next opening. Clearing a key only clears the current input; deleting its template removes the persistent entry. Deleting the final entry retains an empty encrypted vault and its wrapping key until plugin uninstallation removes both the vault and the system credential. Failed uninstall cleanup retains an error for later retry.

Unlocked keys enter the authorized plugin's memory because it needs those values for calculations. The system credential store protects data at rest, not against malicious processes running as the same user or malicious plugin updates. Review plugin sources and update permissions. JavaScript strings cannot be guaranteed to be erased promptly. Closing the plugin page terminates its calculation Worker; inputs and results are not written to preferences or invocation logs.

## Interface language

Since version 1.1.0, Crypto Tools uses the optional SDK 1.5 localization API and immediately follows the host between Chinese and English. Unsupported dictionaries and missing keys fall back to English. The plugin maintains `src/locales/en-US.json` and `src/locales/zh-CN.json` with English keys and does not register language packs with the host.

Language changes update UI text while preserving input, keys, calculations, and results. Generated or copied reports are not rewritten. Older hosts without the new language API retain the plugin's original Chinese interface. Static manifest names, user template names, and original errors from external libraries are outside automatic translation. See [localization](localization.en.md).

## Building and validation

```sh
npm run plugin:crypto-tools
npm run plugin:crypto-tools:dev
npm run test:crypto-tools
npm run test:plugins:browser
cargo test --manifest-path src-tauri/Cargo.toml -p DevToolSpace --lib plugin_secrets
```

In development mode, select `plugins/crypto-tools/`; build output is in its `dist/` directory. Business source, manifests, and permissions remain separate. Build dependencies are contained in the application project without references to the old Python project or external discussion documents. The engine uses `hash-wasm` and `@noble/ciphers`, rather than custom-designed cryptographic algorithms.
