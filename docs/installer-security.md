# Windows installer security and release checks

A green functional build does not prove that an installer is safe. Treat any
browser or antivirus block as a release blocker, not as confirmation of a false
positive. Do not instruct users to disable Safe Browsing, Defender, or SmartScreen.

## CI controls

- Locked npm dependencies are audited before installation; the job fails on findings.
- Locked Windows x64 Cargo dependencies (including build dependencies) are checked
  against OSV. Unavailable or incomplete results fail the job. The only narrowly
  reviewed maintenance notice is chrono 0.4.45 / RUSTSEC-2026-0543; replacing it
  requires checking the persisted UTC timestamp representation. No vulnerability
  exception is enabled. Other platforms require a separate target audit.
- GitHub Actions are pinned to immutable commits and checkout does not persist the
  repository token. Dependencies, source, and produced binaries remain separately
  reviewable. The job retains the existing frontend/Rust and copied-library
  upgrade tests.
- The build-directory EXE, packaged installer, and statically extracted
  application payload must each pass a Microsoft Defender custom scan with
  fresh intelligence. Tauri marks the bundled EXE with its bundle type and
  restores the original EXE after packaging. The upgrade test must verify the
  installed application is byte-for-byte identical to the scanned payload. Missing scanner, nonzero return, stale
  signatures, or file mutation fail the job. The old upgrade fixture is scanned
  before execution too. This is a scan, not proof of absence of malware.
- Release-branch builds require valid Authenticode signatures on both distributed
  executables (the extracted application and the installer).
  A public trust code-signing certificate and timestamped signing workflow must
  be configured separately; no signing credential or developer certificate is
  included. Unsigned branch builds are test artifacts, not public releases.

## Additional verification before distribution

Check and retain the SHA-256 of both the exact final installer and application.
Use an existing VirusTotal report by the exact SHA-256 first. If you choose to
submit a sample, use only a reviewed distribution artifact, never a project
library or other private files. Public VirusTotal uploads can be retained and
shared with security vendors. A report from a different build is not evidence
about the current binary; never treat an engine count as an allowlist or bypass.
Investigate detections and seek vendor review when a false positive is supported
by evidence, including the original artifact, build provenance and hash.

Sources:
- https://learn.microsoft.com/en-us/defender-endpoint/command-line-arguments-microsoft-defender-antivirus
- https://v2.tauri.app/distribute/sign/windows/
- https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.12.4/crates/tauri-bundler/src/bundle.rs
- https://docs.virustotal.com/docs/how-it-works
- https://developers.google.com/search/docs/monitor-debug/security/malware
