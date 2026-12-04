# Soranix Hardened security verification

Updated 2026-12-04. Status: **ready for controlled personal testing on the primary Windows system using the reviewed portable candidate; not a public release or a safety certification**. Upstream attribution remains mixooo/Soranix; review redistribution rights separately.

## Spotify playback result

On 2026-12-04 the user confirmed audible Spotify playback for more than one minute after production VMP signing and the device-recovery fix. The isolated observer recorded successful licensing responses, no licensing HTTP error responses, no SDK playback errors, and no active playback fault during the check. This verifies the reported short-playback/skipping failure is resolved in this test; it is not long-duration or all-account compatibility coverage.

The EVS verifier confirmed the original runtime had a development-only VMP certificate. Production streaming signing and verification with at least one day validity succeeded. The native executable SHA-256 remained 5e4a1c7f6e5c821b7cda28306e5de6e0ca56d352cb8650191aa354f06dccf860. The public signature SHA-256 is 5fa221ee81ba266831c25883d978431cabd80ddd4a4514a607b580cf744312e1. Guest signup configuration/cache were removed before launching the app; no signing credentials were exported. VMP signing is separate from Authenticode signing. See the matching [castLabs issue 193](https://github.com/castlabs/electron-releases/issues/193).

A bounded device-registration/transfer retry and explicit reconnect handling pass the isolated regression suite. Future packages must retain a valid production VMP signature for the exact native executable; the unmodified upstream runtime archive still contains its development signature. The data-only reviewed assembler and guest-only MSI builder replace the old icon-editing/signing build path. Public publishing remains disabled.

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
| Final runtime suite | All 20 checks passed again against the final 1.0.340 portable candidate with networking disabled, with an instrumented portable entry point and separate test profile. Checks cover renderer sandbox/context/Node isolation, trusted bridge, HTTP headers/private-file/traversal/method/Host denial, forged and subframe IPC denial, geometry validation, advertised disabled capabilities, disabled integrations, and malformed Discord frames. |
| Interactive UI | Launch, service selection, library dismissal, settings inspection and normal exit were observed. |
| Installer | Expanded suite passed 36 assertions: install 1.0.339 using the previous reviewed JavaScript, upgrade to current 1.0.340, launch both, restore a deleted file by repair, reject a downgrade, roll back an injected 1.0.341 upgrade failure, launch the restored 1.0.340, uninstall, remove shortcuts, preserve user data and upstream fixtures, and retain the production signature. |
| Installer validation | Full ICE validation ran with zero errors for all three test packages and for the production build entry. Each test package reported 105 ICE91 warnings for per-user file/shortcut locations. These are expected for this strictly per-user installer; see [Microsoft ICE91 documentation](https://learn.microsoft.com/en-us/windows/win32/msi/ice91). No ICE actions were suppressed. Missing guest scripting-engine support was supplied using host-catalog-verified Microsoft DLLs, hash-checked and registered only inside the guest. No MSI was exported for host installation. |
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

## Final candidate and activity review

The portable 1.0.340 candidate was assembled without executing downloaded tools or the app on the host. Native files match the pinned official archive catalog. The exact executable and production signature were retained through renamed installed-payload verification. A fresh read-only mapping exposed only the candidate to the guest; its write probe was denied. Payload hashes were checked before the final test entry was added inside the guest. The delivered package uses main.js and contains no test code, profile, signing credentials or build tools.

Process Monitor captured the authenticated app and a separate fresh-profile startup/idle session, including native child processes with the application executable name. The authenticated trace captured 70,152 app events; the fresh-profile startup trace captured 35,554. Observed file writes were attributable to app profile/cache state, temporary files, Chromium IPC, Windows filesystem metadata and test output. The startup registry mutations were Windows CTF remote-session state, background activity monitoring, notifications metadata and TIP instrumentation. The automatic-startup Run key was opened as an existing key and queried; no Run-key set/delete/new-key event was observed. The authenticated trace recorded HTTPS and configured public DNS traffic. Startup was checked with networking disabled. This is bounded session coverage, not exhaustive future behavior or packet-content analysis; raw traces and account profiles were not exported.

The user reported that Netgear Armor and Malwarebytes found zero issues after being asked to scan the candidate. Their scanner logs were not independently inspected. Microsoft's fresh, signed Safety Scanner 1.463.595.0 failed to initialize in this Windows Sandbox image (0x8007138F, return code 1); no successful Microsoft malware scan is claimed.

Candidate ZIP SHA-256: 25636ed78d80713c409656efba07fd21fc1ffa04607f834436dda631fe2f0f8f.

## Limits and next step

Begin with a controlled, standard-user primary-system test of the reviewed portable package. The app has not been installed or launched on the host. Retain normal antivirus protection; stop and report any security block rather than bypassing it. Spotify Premium and a public developer Client ID are required. Primary-system compatibility and long-duration playback remain untested. Other services and optional integrations are outside the verified Spotify result.

The native executable has no Authenticode signature, although its bytes match the pinned official castLabs runtime and the production VMP signature passed EVS verification. The upstream release is mutable and its Git commit unsigned; local hashes and the reviewed source archive bind this candidate to the tested inputs. Widevine's separate native component update service can change the component after deployment. Future native/runtime changes or signature renewal require fresh provenance and isolated verification. No all-users MSI installation, exhaustive malware certification, main merge or public release is approved by these results. Review redistribution rights separately before any public release.