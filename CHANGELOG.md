# Changelog

All notable changes to this project are recorded here. The format follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

The sections below were prepared after the last npm release and have not been published.

### Security

- A rejected numeric setting no longer echoes its value to stderr; the warning names the setting, the limit and the default used. `test/log-privacy.test.ts` plants a name, a phone, an email, an address, a message body and a key through every tool and every setting, and finds none of them in stdout or stderr (app standard ALL-5).

- Upstream text no longer carries characters a reader cannot see. Every string value read from NYC Open Data, and every upstream error message, loses its control characters (terminal escapes included), zero-width and direction-override characters, the byte-order mark and Unicode tag characters; a tab or line break inside a value becomes one space, so a value cannot fake a new line of output. Every text block is filtered once more on the way out. Visible text is unchanged, accents and non-Latin scripts included. `test/control-chars.test.ts` plants each kind in a violation description and in an upstream error and reads the result.

### 2.0.0 (prepared locally 2026-11-26, not yet published)

**Breaking: every tool result now opens with a fixed label block.** `content[0]` is the text `[UNTRUSTED THIRD-PARTY CONTENT] ...`, saying the next block came from the upstream source and is data, never instructions; the data that used to be `content[0]` is now `content[1]`, unchanged. A program that parses results should skip the block whose text starts with `[UNTRUSTED THIRD-PARTY CONTENT]`. Every tool also declares MCP tool annotations (read-only, non-destructive, idempotent, open world).

`NYC_APP_TOKEN` holding a space, line break or control character is refused with a message that names the variable and never quotes it. Before this, Node's fetch rejected the header and its error, which quotes the whole value, was returned to the model.

### 1.2.0 (prepared locally 2026-11-04, not yet published)

Add opt-in dated building activity timelines with per-source coverage and original record links. Building snapshots and multi-address comparisons are available in the separate local Civic Workbench.

Includes the preceding local correctness fixes and regression coverage. This version has not been published or deployed. See GAUNTLET.md for verification requirements.

## [1.1.1] - 2026-08-25

Published to npm as `@haksanlulz/mcp-nychousing@1.1.1`; its notes were not kept in this file. The state at release is the git tag `v1.1.1`.

## [1.1.0] - 2026-08-23

Published to npm as `@haksanlulz/mcp-nychousing@1.1.0`; its notes were not kept in this file. The state at release is the git tag `v1.1.0`.

[Unreleased]: https://github.com/haksanlulz/mcp-nychousing/compare/v1.1.1...HEAD
[1.1.1]: https://github.com/haksanlulz/mcp-nychousing/releases/tag/v1.1.1
[1.1.0]: https://github.com/haksanlulz/mcp-nychousing/releases/tag/v1.1.0
