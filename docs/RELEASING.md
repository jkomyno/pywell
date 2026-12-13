# Releasing pywell

Only `packages/pywell` goes to npm. The root and playground are private, and Changesets skips versioning and tagging them. The npm page comes from [the package README](../packages/pywell/README.md).

## Check a candidate

Use a clean checkout of the commit you plan to release. Install the pinned tools with `mise install` and the dependencies with `pnpm install --frozen-lockfile`.

```sh
pnpm release:verify
pnpm -C packages/pywell pack --pack-destination ../..
npm publish ./pywell-0.0.1.tgz --access public --dry-run
```

Substitute the version from `packages/pywell/package.json`. The verification script runs lint, type checks, unit tests, a clean SDK build, publint, ESM export validation, a production playground build and Chrome tests. It also installs a tarball in an isolated Vite app and runs Python and type inference. Review the dry run for the package name, version and contents. The tarball includes the worker modules, declarations and Python helper. Pyodide and wheels load separately.

## First publish

1. Confirm the name is still available, check the npm account with `npm whoami`, and review the GitHub CI run for the exact commit. Remove the pre-release notices from the READMEs when preparing the first public version.
2. Once approved, publish the reviewed tarball with `npm publish ./pywell-0.0.1.tgz --access public` using an authenticated npm CLI. Complete the npm authentication prompt.
3. Verify `npm view pywell@latest version dist.integrity repository` against the candidate. Tag that commit as `pywell@0.0.1`, push the tag and create its GitHub release. Use the actual version throughout.

## Trusted publishing

Leave `PYWELL_AUTO_RELEASE` unset until the package exists and the next release is ready. Running **Release** manually on `main` can publish any version missing from npm.

- In the npm package settings, add a [trusted publisher](https://docs.npmjs.com/trusted-publishers/) for GitHub Actions. Use owner `jkomyno`, repository `pywell`, workflow filename `release.yaml` and no environment. Choose direct publishing. Set it up close to the next release so the first trusted publish can validate the configuration within npm's two-day window.
- In GitHub Actions settings, allow GitHub Actions to create pull requests for the Changesets version PR. Set the repository variable `PYWELL_AUTO_RELEASE` to `true` for releases on pushes to `main`.
- The [release workflow](../.github/workflows/release.yaml) runs verification with read-only permissions. Only the subsequent Changesets job can write tags and pull requests and request an OIDC token. npm generates provenance for trusted publishes. No long-lived npm token is needed.

## Later releases

1. Run `pnpm changeset`, select `pywell`, describe the change and commit the resulting Markdown file with the implementation.
2. Merge to `main`. Review the version and changelog in the **chore: version packages** PR. To rehearse locally, run `pnpm version-packages` in a disposable checkout.
3. Merge that PR to publish. Verify the npm version, dist-tag and provenance, the Git tag and the GitHub release.
