# Landing repository extraction

This plan implements the agreed repository and release boundaries. Source inspection used `AiHub-Frontend` commit `3b34912d2d451b84a7b2b27e86960b7c8c25eca6`. The repository extraction and production cutover are pending. [ADR-0025](../adr/0025-separate-landing-repository.md)

## Agreed outcome

| Concern            | Decision                                                                                           |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| Landing repository | Public `AiHub-Ecosystem/AiHub-Landing`                                                             |
| Landing scope      | Current homepage, required assets, legacy redirects and landing-specific tests                     |
| Git history        | Preserve the history of `apps/landing`, then add extracted assets and tests in migration commits   |
| Release branch     | Default branch `dev`, automatic production deployment after successful CI, plus manual deployment  |
| Shared automation  | Reusable deployment workflow in `AiHub-Frontend`, called through a full commit SHA                 |
| Release ownership  | Each repository builds and versions its own application and deploys and rolls back its own service |
| Public URLs        | Landing at `https://aihubproduction.com/`, AIHUB application under `/app`                          |
| Runtime            | Shared VPS, with Compose services `landing` and `frontend`                                         |

## Prepare the standalone Landing repository

1. Record the extraction source SHA and create an isolated checkout for the history extraction. Export the history of `apps/landing` so its contents become the root of the new repository.
2. Add the homepage's required assets from Customer Web, including resources referenced through CSS, fonts, image attributes and nested asset references. Give the Landing site its own asset URLs and verify the rendered page against the current homepage.
3. Add a standalone dependency manifest and lockfile, TypeScript and lint configuration, Dockerfile and test configuration. Preserve the homepage HTML data file at the path its runtime reader expects.
4. Move the landing rewrite and CSS unit tests into the new repository. Adapt the landing and legacy-redirect assertions from `tests/e2e/app-routing.spec.ts` to a standalone Landing test server.
5. Check dependency installation, type checking, the landing tests and the production image. Start the image and verify the homepage and its required assets over HTTP.

The AIHUB application owns the product and demo destinations under `/app`. The Landing application owns legacy redirects such as `/verify-email` and `/reset-password`, including their query strings and existing cache and referrer headers.

## Prepare shared deployment automation

1. Extract the existing Docker build, SSH transfer, service update, smoke check and rollback behavior into a reusable workflow supporting the two applications. Resolve the service and image from the caller repository through a fixed mapping.
2. Check out the caller's source at its commit SHA. Build and tag that application's image with its own source SHA, and use a cache scope specific to that application.
3. Preserve the current application CI gates and image checks. Each repository's deployment must depend on its own successful checks, including checks preceding a manual deployment.
4. Configure production secrets, variables and deployment policies for each caller repository. Reproduce the current `production` environment's `dev` deployment branch policy. The existing deployment requires `VPS_COMPOSE_FILE`, `VPS_HOST`, `VPS_KNOWN_HOSTS`, `VPS_SSH_PRIVATE_KEY` and `VPS_USER`. Verify secret availability in the reusable workflow before an SSH connection or image transfer. A reusable workflow's source repository and a caller's deployment configuration have separate ownership. [GitHub reusable workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)
5. Use one shared VPS lock around the deployment transaction, from recording the previous image through the service update, health checks and any rollback. Configure deployment scheduling to let an active transaction finish. The critical section must account for operations from both repositories.
6. Apply and roll back only the selected service with Compose. Keep the selected service's previous image available until its smoke checks succeed. Verify recovery and report its outcome if a deployment fails.

The fixed deployment mapping is as follows.

| Caller                           | Image            | Compose service | Local smoke URL             |
| -------------------------------- | ---------------- | --------------- | --------------------------- |
| `AiHub-Ecosystem/AiHub-Frontend` | `aihub-frontend` | `frontend`      | `http://127.0.0.1:3000/app` |
| `AiHub-Ecosystem/AiHub-Landing`  | `aihub-landing`  | `landing`       | `http://127.0.0.1:3101/`    |

Retain the existing image transfer over SSH for the extraction. The public reusable workflow is versioned separately from each application's source, and each caller pins the workflow revision it has validated.

## Prepare Customer Web cleanup

Update the root package scripts and lockfile, Dockerfile workspace inputs, ESLint configuration, Playwright servers and routing coverage, and the CI jobs that currently build both images. Remove the extracted landing sources, landing-specific tests and `Dockerfile.landing` once the new repository is ready to own releases.

Trace references to the moved assets before deleting their original copies because Customer Web can use the same files. Preserve Customer Web coverage for `/app`, authentication, demos, the Console and its API contract. Update the README and routing runbook to describe the resulting two-repository setup.

## Switch production ownership

1. Verify the actual VPS Compose configuration, service names, published loopback ports and reverse proxy routes against the deployment mapping. Record the currently deployed image IDs and confirm the rollback path.
2. Publish the reusable workflow and validate the pinned revision. Prepare the new repository's `dev` branch, checks and production configuration, and verify its image before enabling automatic production deployment. Replace the existing `TWO_APP_DEPLOYMENT_READY` guard with the release readiness configuration for each repository during cutover.
3. Coordinate the old landing deployment writer and the new landing writer under the shared VPS lock. Before the first new-repository deployment, retire the old workflow's landing update and account for queued or active old workflow runs. Record the image that the new deployment will replace.
4. Deploy the validated Landing image through the new workflow. Check the public homepage, rendered assets, product and demo links, and legacy authentication redirects. Check `/app/login` and the AIHUB application's deployed image ID after the operation.
5. Complete the Customer Web cleanup and verify both repositories from clean checkouts. Enable normal automatic deployment from Landing `dev` after the controlled cutover succeeds.

If the first Landing deployment fails, restore its recorded previous image and verify public routing before resuming releases. The new workflow must be able to roll back to the image deployed by the old workflow. Record the source SHA and deployed image identity for each service throughout the switch.

## Completion checks

- A clean Landing checkout installs, builds, passes its tests and serves its required assets from its own image.
- A clean Customer Web checkout passes its existing relevant checks and builds its own image after extraction.
- The Landing repository exposes the retained `apps/landing` history and uses `dev` as its default branch.
- PR checks and both automatic and manual release paths use the intended source SHA and pinned shared workflow revision.
- Each caller resolves its production configuration successfully and maps to its designated service and image.
- A successful Landing release changes the Landing image, and the frontend image ID matches the value recorded before that release. The equivalent check passes for a frontend release.
- A failed release restores the selected service's previous image, and the other service's image ID matches its value before the release. Exercise failure recovery through a controlled check before relying on it in production.
- Simultaneous release attempts acquire the shared VPS lock in sequence and finish with consistent service and image state.
- Exactly one active workflow owns production releases for each service after cutover.
- Public homepage assets, `/app` links, and token-bearing legacy redirects pass the routing checks.
