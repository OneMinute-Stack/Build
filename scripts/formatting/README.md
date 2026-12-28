# OMB document formatting

Format Document uses bundled dprint 0.66.1 and local WASM plugins. Option+Shift+F
(macOS) / Alt+Shift+F (Windows/Linux) and Monaco's context menu use the same
provider. Only the current, unsaved buffer is sent through stdin; there is no
format-on-save, project-wide formatting, or source-file write.

## Build assets

Run `pnpm formatters:prepare` before a native build (Tauri's before-dev/build
commands already do this). Node, Rust, and the system `tar` utility are required
on the build machine. The script downloads only the packages in
`src-tauri/formatting/manifest.json`, checks npm archive integrity and individual
artifact SHA-256 digests, and extracts only the named artifact to stdout. No npm
package scripts run. WASM and platform binaries are generated, gitignored build
inputs; they are included in the distributed app, not fetched by end users.

`node scripts/formatting/prepare.mjs --offline` verifies already-provisioned
assets without downloading. For a cross-build, pass the Rust target triple:
`node scripts/formatting/prepare.mjs x86_64-pc-windows-msvc`.
Pinned binaries cover x64/ARM64 macOS, Windows MSVC, and Linux glibc. Other targets
fail explicitly. Native signing may change the sidecar binary; the provisioning
checksum is verified before signing. Plugin bytes are also SHA-256 checked at
runtime before use. The manifest is compiled into the Rust application.

The formatter is not started or compiled during IDE startup. On the first format
request, dprint compiles the necessary plugins into OMB's app cache. Requests use
`DPRINT_AUTO_INSTALL=0`, an empty allowed-host list, a cleared environment, and
explicit configuration with discovery disabled. There are no runtime downloads,
process plugins, shell commands, or use of project/node_modules executables.
Input is limited to 5 MiB, output to 10 MiB, diagnostics to 64 KiB, execution to
30 seconds, and concurrency to one request. A newer buffer revision, cursor move,
closed document, or changed workspace prevents a stale result from being applied.

## Configuration behavior

The nearest `dprint.json`, `dprint.jsonc`, `.dprint.json`, or `.dprint.jsonc` from
the file directory through the workspace root wins. JSONC comments and trailing
commas are supported. The application does not look above the selected workspace.
Supported dprint options and plugin settings are retained; include/exclude globs
are passed to dprint relative to the original configuration directory. The safe
configuration copy is temporary and stored in OMB's cache, never in the project.

Plugin references must identify an exact bundled version using the approved npm
specifier or plugins.dprint.dev URL. They are replaced with the verified local
WASM paths. A different plugin version is an error, not silently substituted.
A configuration without a plugins list uses the registry selection for the file.
Default Markdown/markup formatting also loads the web plugins for embedded code.

Unsupported configuration cases produce a dismissible message and leave the
buffer untouched: `extends` (local or remote), arbitrary/local plugin references,
process plugins, configuration variables, unsupported top-level options such as
per-file overrides, conflicting markup plugins, empty include/exclude arrays,
and patterns outside the configuration directory. Associations supported by a
selected plugin are passed through as plugin options.

If there is no dprint configuration, OMB detects common Prettier, EditorConfig,
Biome, Deno fmt, Ruff/Black, Mago/PHP style, clang-format, CSharpier, StyLua, Taplo,
and SQL formatter configurations and declines to override them. Those formats
are not translated or executed. An explicit compatible dprint configuration is
needed in such projects. This is conservative detection of known filenames,
not a claim to recognize every third-party formatter configuration.

Only when no applicable known configuration exists, OMB uses 100-column width,
two-space indentation, automatic/preserved line endings, and TypeScript/JavaScript
preferred double quotes and semicolons. Plugins retain their language-specific
conventions (for example Go indentation).

## Language coverage and redistribution

| Plugin | Version | Coverage | WASM size (MiB) |
| --- | --- | --- | ---: |
| @dprint/typescript | 0.104.0 | ts, tsx, js, jsx, mts, cts, mjs, cjs | 3.48 |
| @dprint/json | 0.28.2 | json, jsonc | 0.56 |
| @dprint/markdown | 0.30.2 | md, markdown, mdx | 0.78 |
| @dprint/toml | 0.11.2 | toml | 0.54 |
| @dprint/dockerfile | 0.10.2 | dockerfile, Dockerfile, Containerfile | 0.47 |
| @dprint/sql | 0.6.2 | sql | 0.65 |
| @dprint/ruff | 0.12.5 | py, pyi | 11.57 |
| @dprint/mago | 0.45.0 | php | 1.80 |
| @dprint/clang-format | 0.3.3 | c, cc, cpp, cxx, h, hh, hpp, hxx, m, mm | 3.77 |
| @dprint/csharpier | 0.3.2 | cs, csx, csproj, props, targets, slnx, xaml, axaml | 20.06 |
| @dprint/shfmt | 0.3.0 | sh, bash | 0.61 |
| @dprint/stylua | 0.3.0 | lua, luau | 2.63 |
| @jakebailey/dprint-plugin-gofumpt | 0.0.20 | go | 0.72 |
| dprint-plugin-malva | 0.16.1 | css, scss, sass, less | 1.40 |
| dprint-plugin-markup | 0.28.0 | html, htm, vue, svelte, astro | 1.95 |
| dprint-plugin-yaml | 0.6.0 | yaml, yml | 0.55 |
| dprint-plugin-graphql | 0.2.3 | graphql, gql | 0.77 |
| lax-markup | 0.3.2 | xml, svg | 0.42 |

The pinned package metadata declares MIT licenses except clang-format
(Apache-2.0 WITH LLVM-exception). Bundled license texts, including Go/shfmt
third-party BSD notices and the full clang-format license, are in
`src-tauri/formatting/LICENSES.txt` and are shipped as app resources. Plugin
license output was inspected before bundling. The manifest records exact package
URLs, integrity hashes, artifact sizes, and licenses for subsequent review.

Total WASM size is 52.71 MiB. With the macOS ARM64 executable, the formatter
artifacts total 85.72 MiB uncompressed, plus license text. Packaging compression,
signing, and the on-demand compiled plugin cache affect final disk usage.

Rust/rustfmt is intentionally deferred following the request to keep one dprint
WASM execution path and avoid separate adapters. Languages outside the registry
produce an unsupported-language message. SQL formatting uses the selected
plugin's dialect setting; OMB does not infer database dialects from project code.

## Validation

`pnpm build` checks TypeScript and frontend production bundling.
`cargo check --manifest-path src-tauri/Cargo.toml` checks native compilation.

On macOS the bundler signs a separate copy of dprint with the executable-memory
entitlement needed by Wasmtime. The app and other helpers keep their own
entitlements. Test the formatter inside the signed development bundle with a
fresh cache so the test exercises compilation and execution of the TSX plugin.

```sh
BUILD_TEST_APP="$PWD/src-tauri/target/debug/bundle/macos/OneMinute Build.app" \
  cargo test --manifest-path src-tauri/Cargo.toml --lib bundled_formatter_runs_tsx -- --ignored
```

Native execution was validated on macOS ARM64; other target binaries are pinned
but require their respective release-platform smoke tests.
