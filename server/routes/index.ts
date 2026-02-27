import { request as httpRequest } from 'http';
import { request as httpsRequest } from 'https';
import { URL } from 'url';
import { schema } from '@osd/config-schema';
import { IRouter, Logger, SavedObjectsClientContract } from '../../../../src/core/server';
import {
  API_BASE_PATH,
  ClusterType,
  FLEET_SAVED_OBJECT_ID,
  FLEET_SAVED_OBJECT_TYPE,
  FleetCluster,
  FleetConfig,
  FleetNode,
  NodeActionResult,
  UNIT_BY_CLUSTER_TYPE,
  UnitAction,
  UnitStatus,
  AgentStatus,
} from '../../common';

interface NodeHttpResult {
  ok: boolean;
  statusCode: number;
  text: string;
  body?: unknown;
  error?: string;
}

interface FleetNodeInput {
  id?: string;
  name: string;
  agent?: {
    host?: string;
    port?: number;
  };
  managedFiles?: string[];
  // Legacy field support for pre-managed-files payloads.
  config?: {
    opensearchYml?: string;
    dataPrepperConfigYml?: string;
  };
  // Legacy flat format support while migrating.
  host?: string;
  port?: number;
}

interface FleetConfigInput {
  clusters: Array<{
    id?: string;
    name: string;
    type?: ClusterType;
    nodes: FleetNodeInput[];
  }>;
}

interface FleetSavedObjectAttributes {
  fleet: string;
}

const REQUEST_TIMEOUT_MS = 5000;
const validateAbsolutePath = (value: string) => {
  const path = value.trim();
  if (!path.startsWith('/')) {
    return 'must be an absolute path';
  }
};

const absolutePathSchema = schema.string({
  validate: validateAbsolutePath,
});

const fleetSchema = schema.object(
  {
    fleet: schema.object({
      clusters: schema.arrayOf(
        schema.object({
          id: schema.maybe(schema.string()),
          name: schema.string(),
          type: schema.maybe(schema.oneOf([schema.literal('opensearch'), schema.literal('dataprepper')])),
          nodes: schema.arrayOf(
            schema.object({
              id: schema.maybe(schema.string()),
              name: schema.string(),
              agent: schema.maybe(
                schema.object(
                  {
                    host: schema.string(),
                    port: schema.number({ min: 1, max: 65535 }),
                  },
                  { unknowns: 'forbid' }
                )
              ),
              config: schema.maybe(
                schema.object(
                  {
                    opensearchYml: schema.maybe(schema.string()),
                    dataPrepperConfigYml: schema.maybe(schema.string()),
                  },
                  { unknowns: 'forbid' }
                )
              ),
              managedFiles: schema.maybe(schema.arrayOf(absolutePathSchema)),
              host: schema.maybe(schema.string()),
              port: schema.maybe(schema.number({ min: 1, max: 65535 })),
            })
          ),
        })
      ),
    }),
  },
  { unknowns: 'forbid' }
);

const clusterFilterSchema = schema.object(
  {
    clusterId: schema.maybe(schema.string()),
    nodeIds: schema.maybe(schema.arrayOf(schema.string())),
  },
  { unknowns: 'forbid' }
);

const querySchema = schema.object(
  {
    clusterId: schema.maybe(schema.string()),
  },
  { unknowns: 'forbid' }
);

const fileReadSchema = schema.object(
  {
    clusterId: schema.string(),
    nodeId: schema.string(),
    path: absolutePathSchema,
  },
  { unknowns: 'forbid' }
);

const fileWriteSchema = schema.object(
  {
    clusterId: schema.string(),
    nodeId: schema.string(),
    path: absolutePathSchema,
    content: schema.string(),
  },
  { unknowns: 'forbid' }
);

const normalizeManagedFiles = (managedFiles: string[] | undefined): string[] => {
  const seen = new Set<string>();
  const normalized: string[] = [];

  (managedFiles ?? []).forEach((entry) => {
    const path = entry.trim();
    if (!path || !path.startsWith('/') || seen.has(path)) {
      return;
    }
    seen.add(path);
    normalized.push(path);
  });

  return normalized;
};

const normalizeFleet = (fleet: FleetConfigInput): FleetConfig => {
  return {
    clusters: fleet.clusters.map((cluster, clusterIndex) => {
      const clusterId = cluster.id && cluster.id.trim() ? cluster.id : `cluster-${clusterIndex + 1}`;
      const clusterType: ClusterType = cluster.type === 'dataprepper' ? 'dataprepper' : 'opensearch';
      return {
        id: clusterId,
        name: cluster.name.trim() || clusterId,
        type: clusterType,
        nodes: cluster.nodes.map((node, nodeIndex) => {
          const host = (node.agent?.host ?? node.host ?? '').trim();
          const inputPort = node.agent?.port ?? node.port ?? 9600;
          return {
            id: node.id && node.id.trim() ? node.id : `${clusterId}-node-${nodeIndex + 1}`,
            name: node.name.trim() || `node-${nodeIndex + 1}`,
            agent: {
              host,
              port: Number.isFinite(inputPort) && inputPort > 0 ? inputPort : 9600,
            },
            managedFiles: normalizeManagedFiles(node.managedFiles),
          };
        }),
      };
    }),
  };
};

const getTargetNodes = (
  fleet: FleetConfig,
  clusterId?: string,
  nodeIds?: string[],
  clusterType?: ClusterType
) => {
  const selectedNodeIds = new Set(nodeIds ?? []);
  const hasNodeFilter = selectedNodeIds.size > 0;
  const targets: Array<{ cluster: FleetCluster; node: FleetNode }> = [];

  fleet.clusters.forEach((cluster) => {
    if (clusterId && cluster.id !== clusterId) {
      return;
    }
    if (clusterType && cluster.type !== clusterType) {
      return;
    }

    cluster.nodes.forEach((node) => {
      if (hasNodeFilter && !selectedNodeIds.has(node.id)) {
        return;
      }
      if (!node.agent.host.trim()) {
        return;
      }
      targets.push({ cluster, node });
    });
  });

  return targets;
};

const getNodeBaseUrl = (node: FleetNode) => {
  const rawHost = node.agent.host.trim();
  const withProtocol = rawHost.startsWith('http://') || rawHost.startsWith('https://') ? rawHost : `http://${rawHost}`;
  const parsed = new URL(withProtocol);
  const protocol = parsed.protocol || 'http:';
  const host = parsed.hostname || parsed.host;
  const port = parsed.port ? Number(parsed.port) : node.agent.port;
  return `${protocol}//${host}:${port}`;
};

const requestNode = async (
  node: FleetNode,
  path: string,
  method: 'GET' | 'POST',
  payload?: Record<string, unknown>
): Promise<NodeHttpResult> => {
  const url = new URL(path, getNodeBaseUrl(node));
  const client = url.protocol === 'https:' ? httpsRequest : httpRequest;
  const body = payload ? JSON.stringify(payload) : undefined;
  const headers: Record<string, string | number> = {
    accept: 'application/json',
  };
  if (body) {
    headers['content-type'] = 'application/json';
    headers['content-length'] = Buffer.byteLength(body);
  }

  return new Promise((resolve) => {
    const req = client(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method,
        timeout: REQUEST_TIMEOUT_MS,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let body: unknown;
          try {
            body = text ? JSON.parse(text) : undefined;
          } catch (error) {
            body = undefined;
          }

          const statusCode = res.statusCode ?? 0;
          resolve({
            ok: statusCode >= 200 && statusCode < 300,
            statusCode,
            text,
            body,
          });
        });
      }
    );

    req.on('timeout', () => req.destroy(new Error(`Timed out after ${REQUEST_TIMEOUT_MS}ms`)));
    req.on('error', (error) => {
      resolve({
        ok: false,
        statusCode: 0,
        text: '',
        error: error.message,
      });
    });
    if (body) {
      req.write(body);
    }
    req.end();
  });
};

const getNodeById = (fleet: FleetConfig, clusterId: string, nodeId: string) => {
  const cluster = fleet.clusters.find((candidate) => candidate.id === clusterId);
  if (!cluster) {
    return undefined;
  }

  const node = cluster.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) {
    return undefined;
  }

  return { cluster, node };
};

const formatNodeError = (result: NodeHttpResult) =>
  result.error ?? `HTTP ${result.statusCode}${result.text ? `: ${result.text}` : ''}`;

const toRecord = (value: unknown): Record<string, unknown> | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
};

const parseStatusFromBody = (body?: unknown, text?: string): UnitStatus => {
  const fromObject = (value: Record<string, unknown>): UnitStatus => {
    const candidate =
      value.status ??
      value.state ??
      value.unit_status ??
      value.unitStatus ??
      (typeof value.result === 'string' ? value.result : undefined);

    if (typeof candidate === 'string') {
      return parseStatusFromText(candidate);
    }

    if (value.data && typeof value.data === 'object') {
      return fromObject(value.data as Record<string, unknown>);
    }

    return 'unknown';
  };

  if (body && typeof body === 'object') {
    return fromObject(body as Record<string, unknown>);
  }

  if (typeof body === 'string') {
    return parseStatusFromText(body);
  }

  return parseStatusFromText(text ?? '');
};

const parseStatusFromText = (input: string): UnitStatus => {
  const value = input.toLowerCase();
  if (!value) return 'unknown';
  if (value.includes('inactive') || value.includes('stopped') || value.includes('down') || value.includes('failed')) {
    return 'inactive';
  }
  if (value.includes('active') || value.includes('running') || value.includes('up') || value.includes('healthy')) {
    return 'active';
  }
  return 'unknown';
};

const extractJobId = (body?: unknown) => {
  if (!body) return undefined;
  if (typeof body === 'string') return body;
  if (typeof body === 'object') {
    const payload = body as Record<string, unknown>;
    const candidate = payload.job_id ?? payload.jobId ?? payload.id;
    if (typeof candidate === 'string') {
      return candidate;
    }
  }
  return undefined;
};

const getClusterTypeForUnit = (unit: string): ClusterType | undefined => {
  if (unit === UNIT_BY_CLUSTER_TYPE.opensearch) {
    return 'opensearch';
  }
  if (unit === UNIT_BY_CLUSTER_TYPE.dataprepper) {
    return 'dataprepper';
  }
  return undefined;
};

const emptyFleet = (): FleetConfig => ({ clusters: [] });

const parseStoredFleet = (parsed: unknown): FleetConfig => {
  if (!parsed || typeof parsed !== 'object') {
    return emptyFleet();
  }

  const candidate = parsed as Partial<FleetConfigInput>;
  if (!Array.isArray(candidate.clusters)) {
    return emptyFleet();
  }

  try {
    return normalizeFleet(candidate as FleetConfigInput);
  } catch {
    return emptyFleet();
  }
};

const loadFleet = async (
  savedObjectsClient: SavedObjectsClientContract,
  logger: Logger
): Promise<FleetConfig> => {
  try {
    const savedObject = await savedObjectsClient.get<FleetSavedObjectAttributes>(
      FLEET_SAVED_OBJECT_TYPE,
      FLEET_SAVED_OBJECT_ID
    );
    const payload = savedObject.attributes?.fleet;
    if (typeof payload !== 'string' || payload.trim().length === 0) {
      return emptyFleet();
    }
    return parseStoredFleet(JSON.parse(payload));
  } catch (error) {
    if (savedObjectsClient.errors.isNotFoundError(error)) {
      return emptyFleet();
    }
    logger.warn(`fleet_management failed to load fleet: ${String(error)}`);
    return emptyFleet();
  }
};

const saveFleet = async (
  savedObjectsClient: SavedObjectsClientContract,
  fleet: FleetConfig
): Promise<void> => {
  await savedObjectsClient.create<FleetSavedObjectAttributes>(
    FLEET_SAVED_OBJECT_TYPE,
    { fleet: JSON.stringify(fleet) },
    { id: FLEET_SAVED_OBJECT_ID, overwrite: true }
  );
};

export const defineRoutes = (
  router: IRouter,
  logger: Logger
) => {
  router.get(
    {
      path: `${API_BASE_PATH}/fleet`,
      validate: false,
    },
    async (context, _request, response) => {
      const fleet = await loadFleet(context.core.savedObjects.client, logger);
      return response.ok({ body: { fleet } });
    }
  );

  router.put(
    {
      path: `${API_BASE_PATH}/fleet`,
      validate: {
        body: fleetSchema,
      },
    },
    async (context, request, response) => {
      const normalized = normalizeFleet(request.body.fleet as FleetConfigInput);
      await saveFleet(context.core.savedObjects.client, normalized);
      return response.ok({ body: { fleet: normalized } });
    }
  );

  router.get(
    {
      path: `${API_BASE_PATH}/healthz`,
      validate: {
        query: querySchema,
      },
    },
    async (context, request, response) => {
      const fleet = await loadFleet(context.core.savedObjects.client, logger);
      const targets = getTargetNodes(fleet, request.query.clusterId);

      const nodes = await Promise.all(
        targets.map(async ({ cluster, node }) => {
          const result = await requestNode(node, '/healthz', 'GET');
          const status: AgentStatus = result.ok ? 'healthy' : result.statusCode > 0 ? 'unhealthy' : 'dead';

          return {
            clusterId: cluster.id,
            nodeId: node.id,
            status,
            message: result.ok
              ? undefined
              : result.error ?? `HTTP ${result.statusCode}${result.text ? `: ${result.text}` : ''}`,
          };
        })
      );

      return response.ok({ body: { nodes } });
    }
  );

  router.post(
    {
      path: `${API_BASE_PATH}/v1/files/read`,
      validate: {
        body: fileReadSchema,
      },
    },
    async (context, request, response) => {
      const fleet = await loadFleet(context.core.savedObjects.client, logger);
      const target = getNodeById(fleet, request.body.clusterId, request.body.nodeId);

      if (!target) {
        return response.badRequest({
          body: `Node not found for clusterId=${request.body.clusterId}, nodeId=${request.body.nodeId}`,
        });
      }
      if (!target.node.agent.host.trim()) {
        return response.badRequest({ body: `Node ${request.body.nodeId} has no agent host configured` });
      }

      const nodeResult = await requestNode(target.node, '/v1/files/read', 'POST', {
        path: request.body.path,
      });
      if (!nodeResult.ok) {
        return response.customError({
          statusCode: 502,
          body: `File read failed for ${target.node.name || target.node.id}: ${formatNodeError(nodeResult)}`,
        });
      }

      const body = toRecord(nodeResult.body);
      if (!body) {
        return response.customError({
          statusCode: 502,
          body: 'File read response was not valid JSON object',
        });
      }

      return response.ok({ body });
    }
  );

  router.post(
    {
      path: `${API_BASE_PATH}/v1/files/write`,
      validate: {
        body: fileWriteSchema,
      },
    },
    async (context, request, response) => {
      const fleet = await loadFleet(context.core.savedObjects.client, logger);
      const target = getNodeById(fleet, request.body.clusterId, request.body.nodeId);

      if (!target) {
        return response.badRequest({
          body: `Node not found for clusterId=${request.body.clusterId}, nodeId=${request.body.nodeId}`,
        });
      }
      if (!target.node.agent.host.trim()) {
        return response.badRequest({ body: `Node ${request.body.nodeId} has no agent host configured` });
      }

      const nodeResult = await requestNode(target.node, '/v1/files/write', 'POST', {
        path: request.body.path,
        content: request.body.content,
      });
      if (!nodeResult.ok) {
        return response.customError({
          statusCode: 502,
          body: `File write failed for ${target.node.name || target.node.id}: ${formatNodeError(nodeResult)}`,
        });
      }

      const body = toRecord(nodeResult.body);
      if (!body) {
        return response.customError({
          statusCode: 502,
          body: 'File write response was not valid JSON object',
        });
      }

      return response.ok({ body });
    }
  );

  router.get(
    {
      path: `${API_BASE_PATH}/v1/units/{unit}/status`,
      validate: {
        params: schema.object({
          unit: schema.string(),
        }),
        query: querySchema,
      },
    },
    async (context, request, response) => {
      const clusterType = getClusterTypeForUnit(request.params.unit);
      if (!clusterType) {
        return response.badRequest({ body: `Unsupported unit: ${request.params.unit}` });
      }

      const fleet = await loadFleet(context.core.savedObjects.client, logger);
      const targets = getTargetNodes(fleet, request.query.clusterId, undefined, clusterType);

      const nodes = await Promise.all(
        targets.map(async ({ cluster, node }) => {
          const health = await requestNode(node, '/healthz', 'GET');
          if (!health.ok && health.statusCode === 0) {
            return {
              clusterId: cluster.id,
              nodeId: node.id,
              status: 'dead' as UnitStatus,
              message: health.error,
            };
          }

          const statusResult = await requestNode(node, `/v1/units/${request.params.unit}/status`, 'GET');
          const status = statusResult.ok
            ? parseStatusFromBody(statusResult.body, statusResult.text)
            : 'unknown';

          return {
            clusterId: cluster.id,
            nodeId: node.id,
            status,
            message: statusResult.ok
              ? undefined
              : statusResult.error ??
                `HTTP ${statusResult.statusCode}${statusResult.text ? `: ${statusResult.text}` : ''}`,
          };
        })
      );

      return response.ok({ body: { nodes } });
    }
  );

  (['start', 'stop', 'restart'] as UnitAction[]).forEach((action) => {
    router.post(
      {
        path: `${API_BASE_PATH}/v1/units/{unit}/${action}`,
        validate: {
          params: schema.object({
            unit: schema.string(),
          }),
          body: clusterFilterSchema,
        },
      },
      async (context, request, response) => {
        const clusterType = getClusterTypeForUnit(request.params.unit);
        if (!clusterType) {
          return response.badRequest({ body: `Unsupported unit: ${request.params.unit}` });
        }

        const fleet = await loadFleet(context.core.savedObjects.client, logger);
        const targets = getTargetNodes(
          fleet,
          request.body.clusterId,
          request.body.nodeIds,
          clusterType
        );

        const results: NodeActionResult[] = await Promise.all(
          targets.map(async ({ cluster, node }) => {
            const nodeResult = await requestNode(node, `/v1/units/${request.params.unit}/${action}`, 'POST');
            const jobId = extractJobId(nodeResult.body);
            if (!nodeResult.ok) {
              return {
                clusterId: cluster.id,
                nodeId: node.id,
                action,
                accepted: false,
                jobId,
                error:
                  nodeResult.error ??
                  `HTTP ${nodeResult.statusCode}${nodeResult.text ? `: ${nodeResult.text}` : ''}`,
              };
            }
            return {
              clusterId: cluster.id,
              nodeId: node.id,
              action,
              accepted: true,
              jobId,
            };
          })
        );

        const failed = results.filter((result) => !result.accepted).length;
        if (failed > 0) {
          logger.warn(`fleet_management ${action} failed for ${failed}/${results.length} nodes`);
        }

        return response.ok({ body: { results } });
      }
    );
  });

  logger.info('fleet_management routes registered');
};
