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

No runtime tests or malware scans have been performed. Do not install yet.
