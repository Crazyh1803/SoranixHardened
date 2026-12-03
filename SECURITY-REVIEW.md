# Soranix Hardened — security review

Status: experimental, not approved for installation. Upstream: mixooo/Soranix; retain attribution and verify licensing before redistribution.

## Initial changes
- Background clipboard monitor and its native helper removed.
- Upstream automatic updater disabled; compatibility IPC handlers return disabled status.
- Windows build no longer includes clipboard helper.

## Release blockers
- Review all privileged IPC senders, navigation restrictions, session permissions and network destinations.
- Review authentication flows and token handling; use supported authorization mechanisms.
- Audit remaining native balance helper and remove or build from reviewed source.
- Review startup persistence, protocol registration, local HTTP server and legacy scripts.
- Audit lockfile, Electron fork, bundled libraries, installer and build workflows; verify provenance.
- Remove or disable stale UI controls and test manual link entry.
- Perform syntax checks, dependency vulnerability checks and isolated runtime tests with disposable accounts; verify outbound traffic and filesystem access.
- Build independently from a reviewed commit; do not use upstream binaries or enable release workflows before review.

## Verified on 2026-12-03
- Host terminal and Windows Sandbox CLI available. Desktop was locked; no interactive guest session was available.
- Updated package.json and lockfile to override cross-spawn 7.1.0; fresh registry bulk advisory query returned no advisories for the 32 registry packages checked. This excludes native Electron, Chromium and Widevine security status.
- Downloaded all registry archives without lifecycle scripts. Each archive matched lockfile SHA-512 and registry metadata. No npm installation or application execution occurred on the host.
- Node 24.15.0 portable archive matched nodejs.org checksums; node.exe had a valid OpenJS Foundation signature.
- castLabs Electron 45.2.1+wvcus archive SHA-256: a17f87a95a62e8f336d6fa18e57b9bc83d513b02211e4e5771a45cfd7482740e. It matches checksums.json at pinned commit ab2120c6a5d49d412bcb2b7e3f9c9c3e74cb0243 and GitHub's release-asset digest. Executable and source commit are unsigned; release is not immutable. These are provenance limitations, not proof of maliciousness.
- Fresh offline Sandbox used a single read-only staged-input mapping, no clipboard, no host profile or credential directory mappings, and no IPv4 or IPv6 default route. A write probe confirmed the mapping was read-only; no credential environment variables were found by the explicit name-pattern check. No writable output mapping was used.
- Static regression suite, OAuth state/verifier/replay and memory-only credential tests, and skin ZIP bounds/streamed expansion tests passed inside Sandbox.
- All four vendored libraries matched the locked npm archives byte-for-byte. Preserve publisher bytes with vendor/** -text; Git line-ending conversion otherwise changes hashes.
- Portable package assembled inside Sandbox without rcedit, signing, MSI creation or upstream installers.
- Nineteen runtime checks passed using an instrumented portable entry point on the Sandbox service desktop, with original main.js and renderer code. Checks covered window sandboxing/context isolation/Node isolation, renderer bridge, local HTTP headers/private-file/traversal/method/Host rejection, forged IPC sender and subframe rejection, malformed native geometry, absent persistent Spotify token, disabled integrations, and negative/oversized Discord frame rejection. Original portable package.json was restored after instrumentation. This was not an interactive or online account test.

## Additional hardening
- Bounded skin ZIP entry counts, input sizes, declared and actual expanded sizes, and directory offsets; ignore non-image/text payloads and use a null-prototype file map.
- Reject OAuth callbacks with absent state, absent/invalid PKCE verifier, or missing code; consume state/verifier before token exchange.
- Last.fm keys/session secrets now remain in memory; legacy plaintext storage in this fork's isolated profile is cleared. Reconnect after restart.
- Bound native geometry inputs and Discord IPC frame/buffer sizes; close unfinished Discord handshakes.
- Quarantine legacy server/launch/shortcut/process-termination scripts, release builds, signing, MSI creation and publication until verification is complete.

## Remaining installation blockers
- Unlock desktop and establish an interactive guest session to test real window interaction and user-visible permission/navigation behavior.
- Test supported authentication and playback with disposable accounts in a separately contained online environment, without host credentials or writable host shares. Verify actual outbound destinations and filesystem/registry writes. Offline tests cannot establish online behavior.
- Resolve runtime provenance assurance appropriate for host installation; publisher checksums do not establish independently reproducible native binaries or signed publisher identity.
- Build and test a reviewed installer, including clean install, upgrade, uninstall and persistence behavior. Current installer paths remain deliberately quarantined.
- Confirm redistribution licensing before any public binary release.

No malware scan, comprehensive dynamic filesystem/registry trace, real-account playback, installer validation or primary-system test was performed. No main merge or release was made. Do not install on the primary system yet.
