# Reproducing the Windows review

No host application installation or host execution of downloaded build tools is required. All app execution, signing, installer creation and MSI testing in this review took place in Windows Sandbox. The host only downloaded, verified, copied and archived data. Never map a host profile, signing cache or writable host directory into an app test.

## Inputs and startup

Use PowerShell 7 to run `scripts/prepare-sandbox-inputs.ps1`. `-IncludeOnlineTools` also obtains the pinned Python, EVS wheels and WiX inputs and stages the previous reviewed application source for upgrade testing. Review the generated manifest before starting a guest. Use a `.wsb` LogonCommand to run the test script from the read-only staged mapping at `C:\SoranixInput`; do not rely on clipboard transfer. Offline tests disable networking. Online tests use `scripts/test-online-sandbox.ps1` to apply the guest-only outbound restrictions.

The EVS bootstrap is `scripts/test-evs-sandbox.ps1`. Account details and verification codes are entered directly by the user in its guest console. A production streaming signature must pass `castlabs_evs.vmp -n verify-pkg -M 1`. Remove the guest EVS configuration/cache before starting the application. Do not copy a browser profile or account configuration back to the host. A VMP signature is not an Authenticode signature or malware certification.

## Installer validation

The signed-in guest must already contain the production-signed runtime at `C:\SoranixOnline` and the verified portable Python/EVS tools. `tests/installer-final.ps1` prepares the payload and WiX, runs full ICE validation, and tests clean install, real JavaScript application upgrade, missing-file repair, downgrade rejection, failed-upgrade rollback, launch after rollback, uninstall, shortcut removal and preservation of user data and the upstream fixture. The failed-upgrade package is test-only and must never be distributed.

Some stripped Windows Sandbox images lack the script engine used by ICE09/ICE32. This review encountered MSI error 2738. `scripts/prepare-validation-inputs.ps1 -StagingDirectory <stage>` copies the local Windows VBScript DLLs as inert data after verifying their Windows catalog signatures. Inside the disposable guest, `tests/prepare-installer-validation.ps1` checks their staged hashes and registers the engine in the guest COM registry. The host is not changed. These components belong to the test tools and are never included in the application payload. Recreate the input manifest after adding inputs. Do not suppress ICE validation to work around an incomplete validation environment.

The clean build entry is `installer/build-msi.ps1`, restricted to the prepared guest. It rejects changed or unlisted payload files and does not skip ICE validation. The older `tests/installer-isolated.ps1` redirects to the expanded suite.

## Portable package and runtime checks

`scripts/assemble-reviewed.ps1 -RuntimeDirectory <verified-extraction> -SignatureFile <verified-public-signature> -OutputDirectory <new-folder>` only copies data. Every copied native runtime file is checked against `scripts/runtime-file-hashes.json`; the exact production signature is pinned and its certificate expiry is checked. The native executable is renamed but its bytes and signature are preserved. No icon editor, package lifecycle script, signing login or app launch runs on the host. Renewed signatures require a new isolated verification and review of the pinned signature hash.

Run the five `tests/*security.cjs` / playback regression scripts with the portable guest Node runtime and `tests/runtime-isolated.cjs` with the candidate Electron executable and a fresh test profile. The latter uses a test entry point to inspect privileged handlers; the delivered package uses `main.js` and includes no test entry point. Verify the delivered candidate against `payload-hashes.json` before and after testing.

`tests/trace-activity.ps1` uses the official Microsoft Process Monitor portable archive, pinned SHA-256 97330813853e0e514a11ee16a47d4c6fe90148fae834649839afb30487cc8b0b, verified Microsoft executable signature, and a guest-only driver. It records file/registry/process/network events; raw traces remain in the guest. Inspect startup as well as an authenticated session. Summaries are observations of those sessions, not exhaustive future behavior guarantees.

The delivered portable candidate does not include WiX, Python, EVS account files, Process Monitor, test code, browser cookies or a user profile. See `SECURITY-REVIEW.md` for actual results, antivirus evidence and remaining limits. Main merge and public release are separate decisions.
