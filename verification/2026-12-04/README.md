# Saved verification evidence — 2026-12-04

These records accompany the reviewed source at commit `5dd5741b59cf67647acdb22425ee81e04a80d7bc`. They describe the completed isolated tests; subsequent addition of these records changes no application payload bytes. Guest machine identifiers and SIDs in summaries were replaced with labels. No passwords, tokens, signing account files, browser profiles or raw process traces are included.

- `verification-results.json` summarizes the tests and their limits at completion time.
- `final-runtime-results.json` records all 20 runtime checks; `installer-validation-results.json` records the 36 installer assertions.
- The activity and registry summaries cover the measured sessions. Registry open/query events are distinguished from mutations in `registry-activity-review.json`.
- Antivirus results are user-reported for Netgear Armor/Malwarebytes. The Microsoft scanner initialization failure is retained, not counted as a clean scan.
- The provenance records bind the dependencies and native runtime to their recorded publisher hashes.
- `electron.exe.sig` is the public production VMP signature, not a signing credential. Its SHA-256 is `5fa221ee81ba266831c25883d978431cabd80ddd4a4514a607b580cf744312e1`. It is valid only for the exact reviewed native executable. Use this file with `scripts/assemble-reviewed.ps1` after obtaining and verifying that runtime. Renaming the executable requires the matching `.exe.sig` filename, as the assembler does.

`SHA256SUMS.txt` records the original local deliverables, including the 1.0.340 candidate ZIP. The 156 MB application ZIP and the source ZIP are not embedded in Git and have not been published as a release. The source and assembly instructions are available in this repository. Historical references to a pending main-merge decision describe the state when the tests were completed; the user subsequently explicitly authorized merging the work into the fork's main branch.

See [SECURITY-REVIEW.md](../../SECURITY-REVIEW.md) and [VERIFICATION.md](../../VERIFICATION.md) for the findings and reproduction procedure. These records are bounded testing evidence, not a malware-free certification.
