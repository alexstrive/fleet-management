# Fleet Management

An installable OpenSearch Dashboards plugin for operating OpenSearch and Data Prepper units across a fleet of nodes.

## What it does

- Persist fleet configuration in Saved Objects (clusters and nodes).
- Cluster types:
  - `opensearch`
  - `dataprepper`
- Fleet node connection settings are stored under `node.agent`:
  - `node.agent.host`
  - `node.agent.port`
- Per-node managed files:
  - `node.managedFiles` (absolute file paths)
  - Files are read/written through the node agent file API.
- Trigger async unit actions on fleet nodes:
  - `POST /api/fleet_management/v1/units/opensearch/start`
  - `POST /api/fleet_management/v1/units/opensearch/stop`
  - `POST /api/fleet_management/v1/units/opensearch/restart`
  - `POST /api/fleet_management/v1/units/data-prepper/start`
  - `POST /api/fleet_management/v1/units/data-prepper/stop`
  - `POST /api/fleet_management/v1/units/data-prepper/restart`
- Fetch per-node unit state:
  - `GET /api/fleet_management/v1/units/opensearch/status`
  - `GET /api/fleet_management/v1/units/data-prepper/status`
- Fetch per-node agent health:
  - `GET /api/fleet_management/healthz`
- Fleet config routes:
  - `GET /api/fleet_management/fleet`
  - `PUT /api/fleet_management/fleet`
- Managed file routes:
  - `POST /api/fleet_management/v1/files/read`
    - Body: `{ "clusterId": "...", "nodeId": "...", "path": "/absolute/path" }`
  - `POST /api/fleet_management/v1/files/write`
    - Body: `{ "clusterId": "...", "nodeId": "...", "path": "/absolute/path", "content": "..." }`
- Jobs and metrics endpoints are intentionally skipped for now.

## Development

- `yarn osd bootstrap`
- `yarn start` from OpenSearch Dashboards root
- `yarn build` from this plugin folder to produce a distributable zip
