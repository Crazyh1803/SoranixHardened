# Soranix Hardened security verification

Updated 2026-12-04. Status: **not approved for primary-system installation or release**. Upstream attribution remains mixooo/Soranix; review redistribution rights separately.

## Current blocker

Spotify authentication, library access and SDK device registration succeeded in the contained online Sandbox. The user heard only one or two seconds before tracks skipped. Targeted diagnostics subsequently recorded HTTP 500 responses from Spotify licensing endpoints and a playback error. After the stop-on-error change, the user confirmed playback stopped with an error; a later attempt displayed "Device not found." Reliable playback is not verified. A bounded device-registration/transfer retry and explicit reconnect handling now pass the isolated regression suite; an audible playback retry is pending.

The EVS verifier confirmed that the supplied runtime had a development-only VMP certificate. After user-operated account signup in the isolated guest, production streaming signing and verification with at least one day validity succeeded. The native executable SHA-256 remained 5e4a1c7f6e5c821b7cda28306e5de6e0ca56d352cb8650191aa354f06dccf860. Guest signup configuration/cache were removed before launching the app. This addresses the documented matching failure in [castLabs issue 193](https://github.com/castlabs/electron-releases/issues/193), but does not yet establish successful playback. VMP signing is separate from Authenticode signing.

## Verified results

| Check | Actual result |
| --- | --- |
| Registry packages | 32 archives matched both lockfile SHA-512 and registry metadata; fresh bulk advisory response was empty. Native Electron/Chromium/Widevine are excluded from that advisory result. |
| Dependency override | cross-spawn 7.1.0 recorded in package.json and package-lock.json. |
| Node | Portable 24.15.0 archive matched nodejs.org checksums; node.exe had a valid OpenJS Foundation signature. |
| Electron | 45.2.1+wvcus archive matched the checksum at commit ab2120c6a5d49d412bcb2b7e3f9c9c3e74cb0243 and GitHub's release-asset digest. Executable and commit are unsigned; release is not immutable. |
| Bundled libraries | All four vendored libraries matched the locked npm archive files byte-for-byte; Git preserves publisher bytes with vendor/** -text. |
| Offline isolation | One read-only staged-input mapping; a write probe failed as intended. No network default routes, clipboard, host profile or credential directory mappings, or writable output shares. Explicit credential environment-name check was empty. |
| Automatic startup | LogonCommand ran the test script in a fresh signed-in Sandbox without clipboard entry. |
| Regression tests | Static, OAuth state/verifier/replay, memory-only credentials, bounded skin decompression and playback-fault/device-registration recovery tests passed inside Sandbox. |
| Final runtime suite | All 20 checks passed against the final source, with an instrumented portable entry point and separate test profile. Checks cover renderer sandbox/context/Node isolation, trusted bridge, HTTP headers/private-file/traversal/method/Host denial, forged and subframe IPC denial, geometry validation, advertised disabled capabilities, disabled integrations, and malformed Discord frames. |
| Interactive UI | Launch, service selection, library dismissal, settings inspection and normal exit were observed. |
| Installer | 18 assertions passed for per-user install/repair, synthetic MSI upgrade 1.0.339 to 1.0.340, uninstall, upstream-folder sentinel preservation and no automatic app launch. Initial clean install completed successfully after exceeding the original two-minute test limit. The synthetic version test reused an application payload; it is not application-version compatibility coverage. |
| Installer limitation | MSI builds used -sval; ICE validation was skipped. No MSI was exported for host installation. Normal build/sign/install/publish scripts remain quarantined. |
| Online containment | Fresh guest-only firewall configuration enabled all profiles, blocked default outbound traffic, enabled two private-network block rules and five narrow allow rules for HTTPS, public DNS, DHCP and the local UI. Public DNS and authenticated TLS to accounts.spotify.com succeeded. No host firewall setting was changed. |
| Widevine | Installed inside the online Sandbox; DLL version 4.10.3112.0 had a valid Google signature. Its SHA-256 is recorded below. |

## Runtime hashes

- Electron archive SHA-256: a17f87a95a62e8f336d6fa18e57b9bc83d513b02211e4e5771a45cfd7482740e
- Widevine DLL SHA-256: 7b44e84403fbb3faee15ca2d56eb8432fdf4eb68812c4460abdd20972528e825
- Test-only WiX portable archive SHA-256: 6ac824e1642d6f7277d0ed7ea09411a508f6116ba6fae0aa5f2c7daa2ff43d31. Downloaded from the official wix3141rtm GitHub release; its tools are unsigned and were executed only in Sandbox.

## Changes

- Removed native clipboard/audio helpers, upstream update installation, protocol takeover and private Spotify/SoundCloud integrations. The unavailable features now have disabled UI labels. Manual link paste remains available.
- Privileged messages require the trusted main frame. Renderers use isolation and sandboxing; unsolicited permissions/capture are denied.
- Spotify and Last.fm application credentials remain in memory. Website cookies can persist in the separate SoranixHardened guest profile until Sandbox disposal.
- Reject missing OAuth state/code or missing/invalid PKCE verifier; consume state/verifier before token exchange.
- Bound skin ZIP sizes, offsets, entries and streamed expansion; reject malformed geometry and Discord frame sizes.
- Give the fork independent installer upgrade/component identities, install directory, registry keys, shortcuts and AppUserModelId. Removed the Winampify migration launcher and post-install auto-launch.
- Stage only an explicit reviewed source inventory; reject unexpected staged source files rather than copying ignored working-folder credentials.
- Corrected the PowerShell process exit-code check by retaining the process handle and refreshing it.
- Playback errors now disconnect the owning SDK instance, clear playback state and ignore late state events. Reconnection is explicit; unit tests cover stale/duplicate events and disconnect exceptions. Removed the misleading blanket attribution of every playback error to DRM.
- Test-only online diagnostics record destination hostnames, command categories, status codes and playback flags; they do not record passwords, tokens, request contents, track IDs or titles.

## Remaining work

Resolve the demonstrated licensing/device playback failure, complete ICE and application upgrade/rollback validation, establish native-runtime provenance assurance suitable for host installation, and complete process-attributed filesystem/registry and outbound behavior tracing. Widevine uses a separate native component update service; disabling application updates does not disable that service.

These tests are not a malware certification. No comprehensive malware scan, exhaustive dynamic trace or primary-system test was performed. No host application installation, main merge or release was made.
