# Locus

<div align="center">

**The open-source, local-first answer to Google NotebookLM — for video and web sources.**

<sub>开源版 Google NotebookLM · 本地优先 · 视频与网页即来源</sub>

Paste a video or article link, or choose a local media file. Locus saves transcripts and articles as searchable local notes. Open a note in Studio to generate a summary, mindmap, analysis, ideas, or a draft.

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue?style=flat-square)](LICENSE)
[![Open Source · NotebookLM alternative](https://img.shields.io/badge/Open%20Source-NotebookLM%20alternative-7c3aed?style=flat-square)](#locus-vs-google-notebooklm)

</div>

---

## Overview

**Locus is an open-source alternative to Google NotebookLM.** NotebookLM turns the documents you upload into a grounded notebook; Locus does the same job for the sources NotebookLM cannot handle well — video links, web pages, and local media — and does the heavy lifting on your own machine instead of in a cloud pipeline.

> 视频转写和网页正文提取在本机完成。新建媒体笔记时，自动标题会把文字稿发送给模型供应商，短稿使用全文，长稿从开头、中间和结尾取样。工作间工具在确认后发送生成所需的文本。

> [!NOTE]
> Licensed under **Apache-2.0**; the desktop client, worker, and server all live in this repository.

> [!NOTE]
> Desktop builds from this repository run `worker-ts/` on bundled Deno. The Python implementation in `worker/worker_core/` supplies reference outputs for development tests. Current builds support the `iic/SenseVoiceSmall-onnx` transcription model. Platform verification and outstanding release checks are tracked in the [worker plan](docs/exec-plans/active/2026-11-13-worker-typescript-rewrite-plan.md).

| Source | How Locus creates the note |
| --- | --- |
| Supported video link | Download the media and use available subtitles, or transcribe the audio locally. |
| Local video or audio file | Validate the media, extract audio, and transcribe it locally. |
| Web article | Extract the title and body in the system WebView and save the text and Markdown. |

> [!IMPORTANT]
> Locus is for public videos, videos you own, or videos you are authorized to process. It does not bypass platform login walls, CAPTCHA, DRM, copyright restrictions, or privacy boundaries.

## Building from source

The release workflow builds a Windows x64 NSIS installer and a macOS Apple Silicon DMG. For a local installer, install the dependencies and set the media archive path in Quick Start, then run `node scripts/build-installer.mjs --target windows-x64` on Windows or use `--target macos-arm64` on an Apple Silicon Mac. The script prepares resources and invokes Tauri. macOS builds use ad-hoc signing. If Gatekeeper blocks the first launch, use **System Settings → Privacy & Security → Open Anyway**.

## Locus vs Google NotebookLM

| | Google NotebookLM | Locus |
| --- | --- | --- |
| License / hosting | Proprietary, cloud-only | **Apache-2.0**, an app you install and run |
| Sources | Uploaded documents, some video URLs | Video links, public web pages, local media files |
| Where media is processed | Uploaded to Google | **On your machine** for media processing and transcription. Title and Studio requests send text to the selected model provider. |
| Transcription | Cloud ASR | **SenseVoice Small, local** |
| Grounded artifacts | Overviews, mindmaps, reports, study aids | Summary, Mermaid mindmap, insight topics, transcript dissection, platform-style draft |
| Source-grounded chat | Yes, with citations | **Not yet** — Locus generates artifacts, not follow-up answers |
| Multi-source synthesis | Many sources in one notebook | One source per note; collections group notes but do not cross-analyze |

Honest boundary: Locus is not a feature-for-feature clone. It covers the *source → transcript → notebook → grounded artifacts* path and adds local media processing; it does not ship an audio overview, a chat surface, or cross-document reasoning.

## What it does

- One home composer for three inputs: a public/authorized video link, a public web page, or one local video/audio file.
- Local notebook with a sidebar (Home / Notes / Collections / Artifacts), pinned notes, search, rename, collections, and export.
- Video download through `yt-dlp` with focused Douyin / Xiaohongshu / Bilibili fallbacks and a 20-minute per-download budget; valid Xiaohongshu platform subtitles are reused instead of running ASR.
- Web pages loaded in a system WebView and saved as local Markdown with source URL and extraction time.
- Local transcription uses SenseVoiceSmall-ONNX. The first media task downloads any missing model files.
- Studio has four separately confirmed tools. Summary also produces a mindmap. The other tools analyze the source, suggest topics, and generate a draft. A failed generation can be retried from the saved note.
- Model calls can use Locus-managed credit or your own API key (BYOK). BYOK calls are billed by your provider. The desktop UI still checks managed AI eligibility before manual generation, and draft research needs a signed-in account for AnySearch.
- Automatic LLM note titles, a per-user Web dashboard with email-OTP login, and a local-only diagnostic export.
- Windows installer preflight for free space and writability, with a step log at `%TEMP%\install.log`.

One source at a time; this is a local notebook, not a general downloader or batch queue. Platform links may still fail when they are private, expired, region-blocked, login-gated, or otherwise unavailable. Full capability and artifact lists live in [docs/product-specs/](docs/product-specs/) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Why Locus

| Principle | What it means |
| --- | --- |
| Local-first | Videos, audio, transcripts, model caches, and history stay on your machine. |
| Open source | The Apache-2.0 repository includes the desktop client, worker, and account server. |
| Notebook, not a downloader | Every source becomes a reusable local note instead of a one-off export. |
| AI generation | New media notes automatically request a title from a transcript excerpt. Studio tools and transcript polishing run on confirmation. |

## Quick Start

For Windows development, install Node.js, Rust and Visual Studio C++ Build Tools with the x64 redistributable. Run these commands from the repository root. Supply an archive containing the target platform's ffmpeg and ffprobe binaries. If they come in separate archives, also set `APP_FFPROBE_ARCHIVE_URL`.

```powershell
npm ci --prefix app
npm ci --prefix worker-ts
$env:APP_FFMPEG_ARCHIVE_URL = 'C:\path\to\ffmpeg-archive.zip'
node scripts/build-installer.mjs --target windows-x64 --skip-tauri-build
npm --prefix app run tauri:dev:fresh-worker
```

For server checks, install its dependencies with `npm ci --prefix server`. For Python reference tests, run `uv sync --dev`. Select the checks for the changed modules using the [execution gates](docs/EXECUTION_GATES.md).

```powershell
uv run python scripts/validate_agents_docs.py --level WARN
uv run ruff check worker
uv run pytest worker/tests
npm --prefix worker-ts run typecheck
npm --prefix worker-ts test
npm --prefix app test
npm --prefix app run lint
npm --prefix app run build
npm --prefix server test
npm --prefix server run build
cargo test --manifest-path app/src-tauri/Cargo.toml
```

After preparing runtime resources, build a Windows executable with `npm --prefix app run tauri -- build --no-bundle`. The executable is written to `app/src-tauri/target/release/app.exe`. Settings and logs use the fixed app-local directory. The note library, models, and caches use the data location selected in Settings.

## Repository Map

| Path | Role |
| --- | --- |
| `app/` | Tauri + React + TypeScript desktop client |
| `worker-ts/` | TypeScript worker that runs in released builds: download, media validation, ASR, and the Studio tools (summary, dissection, inspiration, draft) |
| `worker/worker_core/` | Python baseline for cross-language goldens and development-time tests; not packaged |
| `server/` | Fastify account, entitlement, and LLM-checkout service |
| `contracts/` | Cross-language task and artifact contracts |
| `deploy/` | Production runbook plus Nginx and systemd reference configs |
| `site/` | Marketing site (gitignored, deployed separately) |
| `docs/` | Product specs, design docs, security, execution plans |
| `AGENTS.md` / `WORKFLOW.md` / `TASKS.md` | Collaboration map, workflow rules, task ledger |

## Security Boundary

- Process public, owned, or authorized sources within the platform's access and privacy controls.
- Automatic media titles send the transcript to the selected LLM provider, up to 12,000 characters. Longer transcripts are sampled from the beginning, middle, and end. Confirming a Studio tool or transcript polish sends the text needed for that operation. Model requests go directly to the managed or user-configured provider. The account service handles sign-in, entitlements, and managed checkout, and receives no source media, transcripts, insights, platform cookies, model caches, or local history.
- Real `.env` files, SQLite databases, backups, logs, model caches, outputs, and secrets stay out of git.

Full boundary: [docs/SECURITY.md](docs/SECURITY.md).

## Documentation

| Topic | Where |
| --- | --- |
| Product specs | [docs/product-specs/](docs/product-specs/) |
| Architecture and design | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/DESIGN.md](docs/DESIGN.md) |
| Security | [docs/SECURITY.md](docs/SECURITY.md) |
| Execution plans and hard gates | [docs/exec-plans/](docs/exec-plans/) · [docs/EXECUTION_GATES.md](docs/EXECUTION_GATES.md) |
| Server deployment | [deploy/README.md](deploy/README.md) · [deploy/server-deployment.md](deploy/server-deployment.md) |
| Release workflow | [.github/workflows/desktop-release.yml](.github/workflows/desktop-release.yml) |
