# Releasing `@waffo/waffo-integrate`

Publishing is **gated**: a tag can only ship a package whose templates compile against the
pinned Waffo SDKs in all five languages. Never `npm publish` by hand — always go through the tag flow.

For 1.8.0, publish and verify the five SDKs first. Check Java and Node 3.5.0, Go
v2.5.0, PHP 0.7.0 and Python 0.9.0b0 from their public registries in clean projects.
Use `python -m pip install "waffo==0.9.0b0"` for the Python prerelease. Run the
subscription event examples against those versions before tagging integrate. The
pinned template tests alone do not exercise the new handlers.

## Gates (defense-in-depth)

1. **PR CI** — `.github/workflows/ci.yml` runs on pushes to `main` and pull requests: unit tests + the 5-language
   template compile harness in `--strict` mode. Must be green.
2. **Branch protection** *(GitHub setting — recommended, not in-repo)* — require `ci.yml` to pass
   before a PR can merge to `main`, so `main` stays releasable.
3. **Publish gate** — `.github/workflows/publish.yml` (tag-triggered) re-runs the full gate in
   `--strict` mode with all five toolchains installed, then `npm publish`. A red build never
   publishes, even if the tag was cut from a bad commit.

## Steps

1. Confirm `main` is green (CI passing on the latest commit).
2. On a release branch off `main` (convention: `ft-release-vX.Y.Z-zzyYYYYMMDD`):
   - Bump `version` in `package.json` — semver: **patch** = fixes, **minor** = new templates / rules /
     languages, **major** = breaking changes to the skill contract.
   - Add a `## [X.Y.Z] - YYYY-MM-DD` section to `CHANGELOG.md`.
   - *(recommended)* run `npm run test:unit && node tests/compile-templates.mjs --strict` with all five toolchains and network access. Plain `npm test` can skip missing toolchains.
3. Open a PR, get it reviewed, and **merge to `main` on GitHub** (PRs are merged manually — never auto-merged).
4. Run this read-only check from a clean checkout of the approved commit. Set
   `APPROVED_SHA` to the full SHA reviewed on GitHub. Confirm its CI passed and run the strict gate on Node 24 as well as the CI version. The workflow
   runs for **any** `v*` tag and does not check the branch or compare the tag with the manifest.

   ```bash
   (
     set -euo pipefail
     changes="$(git status --porcelain)"
     test -z "$changes"
     test "$(git rev-parse HEAD)" = "${APPROVED_SHA:?Set the reviewed commit SHA}"
     test "$(git ls-remote --exit-code origin refs/heads/main | cut -f1)" = "$APPROVED_SHA"
     version="$(node -p "require('./package.json').version")"
     node -e 'if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(process.argv[1])) process.exit(1)' "$version"
     grep -Fq "## [$version] - " CHANGELOG.md
     tag="v$version"
     existing="$(git ls-remote --tags origin "refs/tags/$tag")"
     test -z "$existing"
     versions="$(npm view @waffo/waffo-integrate versions --json --registry=https://registry.npmjs.org)"
     node -e 'const v = JSON.parse(process.argv[1]); if (!Array.isArray(v) || !v.length || v.includes(process.argv[2])) process.exit(1)' "$versions" "$version"
     printf 'Available tag %s at %s\n' "$tag" "$APPROVED_SHA"
   )
   ```

5. After release approval, create the printed tag at the **same reviewed SHA** and push
   only that tag to origin. This starts the internal-link check, unit tests, strict compile,
   npm publication and GitHub Release. Stop if the SHA, tag availability or version changed.
6. Verify the exact version, the `latest` dist-tag and GitHub Release independently.
   Install the exact published package in a clean directory and rerun the verifier and SDK
   integration examples with the released SDKs. The template harness uses pinned dependencies.

## If the publish job fails after tagging

Inspect the failed step, the remote tag target and the exact npm version before retrying.
If npm already published that version, verify its contents. If only GitHub Release creation
failed, complete that step against the existing tag after approval. Do not repeat publication.
If the package is absent, diagnose the failure before retrying. For a code or version change,
use a new PR and a new version. Keep existing release tags intact.

## Toolchains the gate needs

Java 17, Go 1.21, Node 20 (CI) or 24 (publish), Python 3.12, PHP 8.0 with Composer — all set up by `ci.yml` / `publish.yml`. SDK versions are
**pinned** in `tests/harness/*.mjs`; bumping an SDK is a deliberate change that re-runs the compile
gate — which is how a removed/renamed SDK field gets caught *before* release rather than in a
merchant's `mvn compile`.
