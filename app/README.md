# Locus Desktop App

This directory contains the Tauri + React desktop client for Locus.

Start with the project-level [README](../README.md) for product scope, release downloads, supported links, and quality gates. This file only keeps the app-local development shortcuts close to the desktop source.

## Common Commands

Run these commands from the repository root in PowerShell.

```powershell
Push-Location app
npm ci
Pop-Location
npm --prefix app test
npm --prefix app run lint
npm --prefix app run build
npm --prefix app run tauri -- build --no-bundle
```

For native development with worker changes, prepare the bundled Deno and media tools using the repository's installer build script. Then run `npm --prefix app run tauri:dev:fresh-worker` to copy the current TypeScript worker into the desktop resources and start Tauri.

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/)
- [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode)
- [rust-analyzer](https://rust-analyzer.github.io/)
