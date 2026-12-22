# Cloud builds and releases

Repository: https://github.com/LE-saber/Meshport

## Source validation

Pushes to `main` and pull requests run CI. It checks Go formatting, static analysis, client-side JavaScript, integration tests with real frps/frpc binaries, race detection, and cross-compilation for Linux and Windows on amd64/arm64.

The server uses Linux-specific interfaces. Run the full `go test ./...` suite on Linux.

## Draft releases

1. In GitHub, open **Actions → Release → Run workflow**.
2. Select `main` and optionally supply a version such as `0.1.0-rc.1` (without the leading `v`). The default is `0.0.0-dev.<run number>`.
3. Check that server, desktop, Android, and publishing jobs pass.
4. Download the artifacts from Actions or the draft Release and test them on real devices.

Manual workflows create a **draft** rather than immediately publishing a public release.

| Artifact | Platform |
|---|---|
| `meshport-server-<version>-linux-<arch>.tar.gz` | Linux amd64/arm64 |
| `meshport-desktop-<version>-linux-<arch>.tar.gz` | Linux amd64/arm64 |
| `meshport-desktop-<version>-windows-<arch>.zip` | Windows amd64/arm64 |
| `meshport-android-<version>-<ABI>.apk` | Universal, arm64-v8a, armeabi-v7a, x86_64 |
| `SHA256SUMS.txt` | Release checksums |

The Android `anet` dependency uses Go internal symbols. Go 1.23+ needs `-ldflags "-checklinkname=0"` for this integration; the build workflow and `make android-aar` already apply it. See the [upstream anet notes](https://github.com/wlynxg/anet#how-to-build-with-go-1230-or-later). Recheck device networking behavior when upgrading Go or the dependency.

## Android signing

Use the manual Release workflow. The unsigned Android assets are intermediate files. Keep the application ID `io.meshport.app` and increase VERSION_CODE for each build. Keep the permanent PKCS12 signing key and its unlock file on the private signing host, outside the repository and Actions. Never publish temporary runner signatures.

Verify the draft commit and checksums. Transfer only the unsigned APKs to a private directory on the signing host, then run `bash scripts/sign-android.sh KEY_DIRECTORY APK_DIRECTORY`. Verify the signing certificate against the original release certificate, replace unsigned files with signed APKs in the draft and regenerate SHA256SUMS.txt for all distributed files. Back up the signing directory separately under administrator control. Loss of that key prevents future in-place updates.

## Publishing

Publish verified drafts only. The client's manual update check lists public releases and prereleases, never drafts. Windows users extract the ZIP and run Install-Meshport.cmd to replace the per-user binary. Android users confirm the downloaded update in the OS installer. An old temporary signature cannot be converted by an upgrade. Do not uninstall an old client until you have a usable recovery method.

## Device recovery

Choose encrypted key backup from the registered client's settings. Use a unique, strong key password. The client encrypts the device identity seed, box key, device ID and pinned origin with Argon2id and XChaCha20-Poly1305. The server stores only this encrypted backup in addition to its ordinary device records. No chat history or files are included. An administrator can display its sensitive recovery code from the device drawer on the SSH-only console. Quit the old device first. Scan or paste that code in the unregistered client and supply the password locally. Recovery proves possession against the pinned server and verifies the box key before writing changes. It does not revoke another copy of the same keys. After key rotation create a new backup. Anyone with the recovery code can attempt offline password guesses. Treat all copies as confidential.

The console is embedded from internal/console/web and remains loopback-only. SSH helper scripts are packaged under deploy/access.

## Moving Android installations to the original package

Keep the fixed signing key and the original io.meshport.app ID. Never uninstall a legacy client just to try an APK. The old temporary signature cannot be upgraded in place. Preserve needed local files and history first. Quit the old Android client. If an encrypted backup exists, use its recovery QR and password. Otherwise, in the SSH-only console select the offline Android device by DID and choose Migrate legacy app. Reauthenticate with administrator credentials and MFA if enabled. The latest code is valid once for ten minutes. Redeem it from the Android registration scanner. Issuing a code changes no keys. Redemption replaces identity, box and FRP credentials and invalidates old sessions. Device ID, name, membership and grants remain. Old encrypted content is not recovered. Verify peer identities again.

For a safe transition use an unregistered fixed-signature Astra.2 installation as a bridge while legacy Meshport remains installed. After redeeming, verify the DID, back up keys with a strong password, and verify recovery QR availability before removing legacy Meshport. Stop Astra.2 and restore into Meshport using the password. Never run both copies together. An already registered Astra.2 installation should use its own encrypted backup, not another device's code.
