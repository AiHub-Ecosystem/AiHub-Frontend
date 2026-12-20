# Two-app routing cutover

`AiHub-Ecosystem/AiHub-Frontend` builds `aihub-frontend` and `AiHub-Ecosystem/AiHub-Landing` builds `aihub-landing`. The VPS Compose project defines services `frontend` and `landing`, published on `127.0.0.1:3000` and `127.0.0.1:3101`. The reverse proxy preserves the `/app` prefix.

```nginx
location = /app { proxy_pass http://127.0.0.1:3000; }
location ^~ /app/ { proxy_pass http://127.0.0.1:3000; }
location / { proxy_pass http://127.0.0.1:3101; }
```

The `frontend` service serves the Next.js app configured with `basePath: "/app"`; preserve the request URI when proxying. The Landing app handles `/` and redirects former page URLs (including email verification and password reset links) to `/app/...`. Keep query strings intact. Do not route `/api/*` to the Landing app as a compatibility API; browser BFF callers now use `/app/api/*`.

Each caller pins `.github/workflows/deploy-service.yml` in `AiHub-Frontend` to a full commit SHA. A push to `dev` or manual run deploys after that repository's CI succeeds when its `PRODUCTION_DEPLOYMENT_READY` variable is `true`. Each repository has a `production` environment restricted to `dev` and supplies `VPS_HOST`, `VPS_USER`, `VPS_COMPOSE_FILE`, `VPS_SSH_PRIVATE_KEY` and `VPS_KNOWN_HOSTS` through its environment secrets.

The shared workflow maps each caller to its image and Compose service, transfers the selected image, then holds `/tmp/aihub-web-deploy.lock` on the VPS through the update, smoke checks and rollback. The containers are named `aihub-frontend` and `aihub-landing`. The Compose image references resolve to `aihub-frontend:latest` and `aihub-landing:latest`. Each release records the source SHA and image ID, keeps the previous image under its `rollback` tag and verifies the other service's image ID throughout the transaction.

The extraction sequence and verification checklist are recorded in [the repository extraction plan](landing-repository-extraction.md).

The Sandbox BFF runtime (`frontend-sandbox`) and its own Web Session client secret are described in [the Sandbox BFF runtime procedure](frontend-sandbox-runtime.md).

Customer Web's BFF request-ID mapping, trusted-ingress requirements and
operator-only log retention are documented in [the request correlation procedure](request-correlation.md).
