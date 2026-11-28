# Windows Installer Preflight and Step Log

## Intent

The NSIS installer needs sufficient space on the target volume and write access to the chosen installation directory. An interactive install reports either failure before copying the payload.

This change adds a preflight before any file is written: it measures free space on the target volume, probes that `$INSTDIR` is writable, and records both results plus the surrounding install steps in one plain-text log that a user can attach to a report.

## Behavior

The preflight runs inside `NSIS_HOOK_PREINSTALL`, which the Tauri template inserts at the top of `Section Install` after `SetOutPath $INSTDIR` and before the first `CreateDirectory` or `File`. Two checks run there:

- Free space: the volume holding `$INSTDIR` must report at least `ESTIMATEDSIZE` plus a 256 MB margin. The margin covers installer scratch space and the WebView2 bootstrapper, neither of which is part of the estimated payload.
- Writability: the installer creates `$INSTDIR` if needed, creates and deletes a probe file inside it, and treats any failure as not writable. A directory the installer created only for the probe is removed again when the probe fails and the directory is empty.

In interactive mode a definitive failure shows one Chinese message naming the failed check, the measured numbers or the path, and the log file path, then aborts the install so the user can pick another location or free space. In silent, passive and `/UPDATE` runs the same checks run and are logged but never block, because an unattended upgrade that stops on a measurement is worse than one that fails later with the existing write error.

If the installer cannot measure free space at the selected path or its volume root, it logs `step=freespace result=unknown` and proceeds to the writability check.

## Step log

Every install appends to `$TEMP\install.log`. Before appending a line, the hook removes a previous log larger than 65,536 bytes.

```
time=2026-11-09 16:55:01 step=preinstall start mode=interactive instdir=...
time=2026-11-09 16:55:01 step=security product=360 安全卫士
time=2026-11-09 16:55:01 step=freespace result=ok free_mb=95716 required_mb=1080
time=2026-11-09 16:55:01 step=writability result=ok
time=2026-11-09 16:55:02 step=copy start
time=2026-11-09 16:55:09 step=install done
```

The log records timestamps, install mode and directory, the detected security product, space measurements, probe results and installation steps. The diagnostics bundle excludes this file.

## Boundaries

The preflight never changes the install path, never elevates, never retries, and never attempts to bypass a scanner. It does not replace the security-software advisory, which still runs first and stays advisory. Uninstall, the updater payload, and the macOS DMG are untouched. A user who deliberately installs into an unusual location can still do so when the probe succeeds.

## Acceptance

With sufficient space and write access the preflight completes and `install.log` records both checks. An interactive install with an unwritable target shows a Chinese message naming the target and the log file before payload copying starts. A silent install logs the failure and still attempts the copy.
