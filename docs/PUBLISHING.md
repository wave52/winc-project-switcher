# Releasing Project Switcher

## Build

1. Bump the version in `package.json` and `plugins/project-switcher/plugin.json`. Use a new version for every release. Keep the existing binary URLs until the new assets exist.
2. Run `npm run check` and `npm test`. For local development, `npm run deploy` installs a Node.js copy in Winc. It leaves the published manifest in the working tree untouched.
3. Push the tested source to `main` and run **Actions → Release → Run workflow** on that branch. Wait for all builds and the publish job to finish. Keep the source unchanged until the release is pinned.

The workflow runs the tests with Node.js and the compiled executable on each native runner. It publishes a runtime archive for each supported platform and architecture (macOS arm64/x64, Linux arm64/x64 and Windows x64), a Winc installer named `project-switcher.zip`, and `SHA256SUMS`. The release tag points to the source used for the build.

## Pin the release

From the same source checkout, with GitHub CLI authenticated, run:

```sh
npm run release:manifest
npm test
winc plugin check plugins/project-switcher
git diff -- plugins/project-switcher/plugin.json
```

Compare the manifest with the one inside the installer, then commit the updated manifest and push it to `main`. This second commit is the one to register. Keep the release assets unchanged.

## Registry review

Follow the [official submission guide](https://github.com/DEEIX-AI/winc-registry/blob/main/.github/CONTRIBUTING.md). Pin the complete SHA of the manifest commit in `plugins/onewindow.project-switcher.toml`. Include the Actions build link, release, permissions, runtime requirements and data handling in the review request. Publishing a release does not submit a Registry PR.

## Runtime

The build bundles the JavaScript source with Bun 1.5.0. Each runtime ZIP includes Bun’s licensing and rebuilding instructions in `LICENSE.bun`. To rebuild locally, put a supported Bun executable on PATH and run `npm run build:binary` on the target system. The cross-platform build script runs the compiled executable’s tests, verifies the matching Bun license checksum, and packages the archive (using PowerShell on Windows).
