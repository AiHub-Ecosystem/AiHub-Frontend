# Separate the Landing site repository

The team needs separate repository ownership for the Landing site and the AIHUB application. The Landing site will move to the public `AiHub-Ecosystem/AiHub-Landing` repository with the current homepage, its required assets and landing-specific tests. Each repository will run CI against its own source and invoke a reusable deployment workflow maintained in AiHub-Frontend, pinned to a full commit SHA. Each application will have its own release version, deployment and rollback on the shared VPS. This supersedes the repository ownership decision in ADR-0023. [Split Customer Web into independently deployed applications](0023-split-customer-web-apps.md)

The public origin will serve the Landing site at `https://aihubproduction.com/` and the AIHUB application under `/app`. The extraction covers the homepage and legacy redirects. Customer Web owns the other marketing pages, API documentation, demos, authentication and Console. The Landing repository will own the assets needed to render its homepage, including assets currently served through `/app/meltano-mirror/` and `/app/assets/`.

The Landing repository will preserve the Git history of `apps/landing`. Assets and tests extracted from other paths will be added in migration commits. Its default branch will be `dev`, and changes pushed to `dev` will automatically deploy to production after CI succeeds. Manual deployment will also be available.

## Consequences

The Landing repository needs its own dependency lockfile, build inputs, container configuration and tests. Deployments must update and roll back their selected service independently. The shared deployment implementation must coordinate operations on shared VPS resources across repositories. Navigation into the AIHUB application and legacy authentication links require coverage at the routing boundary.

The migration sequence and completion checks are recorded in the deployment plan. [Landing repository extraction](../deployment/landing-repository-extraction.md)
