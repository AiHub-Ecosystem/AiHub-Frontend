# Split Customer Web into independently deployed applications

The repository ownership decision is superseded by ADR-0025. [Separate the Landing site repository](0025-separate-landing-repository.md)

Customer Web will remain in one Turborepo repository but build as two Next.js applications: `apps/landing` serves the public site at `/`, and `apps/customer-web` serves the AIHUB application under `/app`. A reverse proxy routes requests to separate deployments; the AIHUB app uses Next.js `basePath: "/app"`. Existing page URLs redirect to their `/app` equivalents, email verification and password reset paths remain compatible, and BFF endpoints move to `/app/api`.
