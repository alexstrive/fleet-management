import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiCallOut,
  EuiCodeEditor,
  EuiFieldNumber,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiOverlayMask,
  EuiPage,
  EuiPageBody,
  EuiPageContent,
  EuiPageContentBody,
  EuiPageHeader,
  EuiPanel,
  EuiSelect,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { CoreStart } from '../../../../src/core/public';
import 'brace/mode/yaml';
import 'brace/theme/textmate';
import {
  API_BASE_PATH,
  ClusterType,
  FleetCluster,
  FleetConfig,
  FleetNode,
  NodeActionResult,
  PLUGIN_NAME,
  UNIT_BY_CLUSTER_TYPE,
  UnitAction,
  UnitStatus,
  AgentStatus,
} from '../../common';

interface FleetManagementAppDeps {
  notifications: CoreStart['notifications'];
  http: CoreStart['http'];
}

interface NodeStatusView {
  agentStatus: AgentStatus;
  unitStatus: UnitStatus;
  message?: string;
}

interface ConfigEditorState {
  clusterId: string;
  nodeId: string;
  path: string;
  nodeName: string;
}

interface ManagedFileReadResponse {
  path: string;
  encoding: string;
  content: string;
  size_bytes: number;
  sha256: string;
  mtime: string;
  mode: string;
}

interface ManagedFileWriteResponse {
  path: string;
  created: boolean;
  size_bytes: number;
  sha256: string;
  mtime: string;
  mode: string;
}

const createId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
const isAbsolutePath = (value: string) => value.startsWith('/');
const getManagedFileIconType = (path: string) => (path.toLowerCase().endsWith('.yml') ? 'gear' : 'document');

const createNode = (): FleetNode => ({
  id: createId('node'),
  name: 'node',
  agent: {
    host: '',
    port: 9600,
  },
  managedFiles: [],
});

const createCluster = (type: ClusterType = 'opensearch'): FleetCluster => ({
  id: createId('cluster'),
  name: 'cluster',
  type,
  nodes: [createNode()],
});

const CLUSTER_TYPE_OPTIONS: Array<{ value: ClusterType; text: string }> = [
  { value: 'opensearch', text: 'OpenSearch' },
  { value: 'dataprepper', text: 'Data Prepper' },
];

const nodeKey = (clusterId: string, nodeId: string) => `${clusterId}:${nodeId}`;

const getStatusColor = (status: UnitStatus | AgentStatus) => {
  if (status === 'active' || status === 'healthy') return 'success';
  if (status === 'inactive' || status === 'unhealthy') return 'danger';
  if (status === 'dead') return '#000';
  return 'hollow';
};

export const FleetManagementApp = ({ http, notifications }: FleetManagementAppDeps) => {
  const [fleet, setFleet] = useState<FleetConfig>({ clusters: [] });
  const [savedFleetSerialized, setSavedFleetSerialized] = useState<string>(
    JSON.stringify({ clusters: [] } as FleetConfig)
  );
  const [statusByNode, setStatusByNode] = useState<Record<string, NodeStatusView>>({});
  const [collapsedClusters, setCollapsedClusters] = useState<Record<string, boolean>>({});
  const [managedFileDraftByNode, setManagedFileDraftByNode] = useState<Record<string, string>>({});
  const [configEditor, setConfigEditor] = useState<ConfigEditorState | null>(null);
  const [configEditorValue, setConfigEditorValue] = useState('');
  const [isConfigEditorLoading, setIsConfigEditorLoading] = useState(false);
  const [isConfigEditorSaving, setIsConfigEditorSaving] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [lastRefresh, setLastRefresh] = useState<string | null>(null);
  const fleetSerialized = useMemo(() => JSON.stringify(fleet), [fleet]);
  const isFleetDirty = useMemo(() => fleetSerialized !== savedFleetSerialized, [fleetSerialized, savedFleetSerialized]);

  const updateCluster = useCallback((clusterId: string, updater: (cluster: FleetCluster) => FleetCluster) => {
    setFleet((prev) => ({
      clusters: prev.clusters.map((cluster) => (cluster.id === clusterId ? updater(cluster) : cluster)),
    }));
  }, []);

  const toggleClusterCollapsed = useCallback((clusterId: string) => {
    setCollapsedClusters((prev) => ({
      ...prev,
      [clusterId]: !prev[clusterId],
    }));
  }, []);

  const openConfigEditor = useCallback(async (cluster: FleetCluster, node: FleetNode, path: string) => {
    setConfigEditor({
      clusterId: cluster.id,
      nodeId: node.id,
      path,
      nodeName: node.name || node.id,
    });
    setConfigEditorValue('');
    setIsConfigEditorLoading(true);

    try {
      const result = await http.post<ManagedFileReadResponse>(`${API_BASE_PATH}/v1/files/read`, {
        body: JSON.stringify({
          clusterId: cluster.id,
          nodeId: node.id,
          path,
        }),
      });
      setConfigEditorValue(result.content ?? '');
    } catch (error) {
      notifications.toasts.addDanger(`Failed to load ${path}: ${String(error)}`);
    } finally {
      setIsConfigEditorLoading(false);
    }
  }, [http, notifications]);

  const closeConfigEditor = useCallback(() => {
    setConfigEditor(null);
    setConfigEditorValue('');
    setIsConfigEditorLoading(false);
    setIsConfigEditorSaving(false);
  }, []);

  const saveConfigEditor = useCallback(async () => {
    if (!configEditor) {
      return;
    }

    try {
      setIsConfigEditorSaving(true);
      await http.post<ManagedFileWriteResponse>(`${API_BASE_PATH}/v1/files/write`, {
        body: JSON.stringify({
          clusterId: configEditor.clusterId,
          nodeId: configEditor.nodeId,
          path: configEditor.path,
          content: configEditorValue,
        }),
      });
      notifications.toasts.addSuccess(`Saved ${configEditor.path}`);
      closeConfigEditor();
    } catch (error) {
      notifications.toasts.addDanger(`Failed to save ${configEditor.path}: ${String(error)}`);
    } finally {
      setIsConfigEditorSaving(false);
    }
  }, [closeConfigEditor, configEditor, configEditorValue, http, notifications]);

  const addManagedFile = useCallback(
    (clusterId: string, nodeId: string) => {
      const key = nodeKey(clusterId, nodeId);
      const draftPath = (managedFileDraftByNode[key] ?? '').trim();

      if (!draftPath) {
        notifications.toasts.addWarning('Enter a file path first.');
        return;
      }
      if (!isAbsolutePath(draftPath)) {
        notifications.toasts.addDanger('Managed file path must be absolute, for example /etc/opensearch/opensearch.yml');
        return;
      }

      updateCluster(clusterId, (cluster) => ({
        ...cluster,
        nodes: cluster.nodes.map((candidate) => {
          if (candidate.id !== nodeId) {
            return candidate;
          }
          const existing = candidate.managedFiles ?? [];
          if (existing.includes(draftPath)) {
            notifications.toasts.addWarning(`${draftPath} is already in this node.`);
            return candidate;
          }
          return {
            ...candidate,
            managedFiles: [...existing, draftPath],
          };
        }),
      }));

      setManagedFileDraftByNode((prev) => ({ ...prev, [key]: '' }));
    },
    [managedFileDraftByNode, notifications, updateCluster]
  );

  const removeManagedFile = useCallback(
    (clusterId: string, nodeId: string, path: string) => {
      updateCluster(clusterId, (cluster) => ({
        ...cluster,
        nodes: cluster.nodes.map((candidate) =>
          candidate.id === nodeId
            ? {
                ...candidate,
                managedFiles: (candidate.managedFiles ?? []).filter((entry) => entry !== path),
              }
            : candidate
        ),
      }));
    },
    [updateCluster]
  );

  const refreshStatuses = useCallback(
    async (targetFleet: FleetConfig) => {
      const [healthResponse, openSearchUnitResponse, dataPrepperUnitResponse] = await Promise.all([
        http.get<{ nodes: Array<{ clusterId: string; nodeId: string; status: AgentStatus; message?: string }> }>(
          `${API_BASE_PATH}/healthz`
        ),
        http.get<{ nodes: Array<{ clusterId: string; nodeId: string; status: UnitStatus; message?: string }> }>(
          `${API_BASE_PATH}/v1/units/${UNIT_BY_CLUSTER_TYPE.opensearch}/status`
        ),
        http.get<{ nodes: Array<{ clusterId: string; nodeId: string; status: UnitStatus; message?: string }> }>(
          `${API_BASE_PATH}/v1/units/${UNIT_BY_CLUSTER_TYPE.dataprepper}/status`
        ),
      ]);

      const next: Record<string, NodeStatusView> = {};

      targetFleet.clusters.forEach((cluster) => {
        cluster.nodes.forEach((node) => {
          next[nodeKey(cluster.id, node.id)] = { agentStatus: 'unknown', unitStatus: 'unknown' };
        });
      });

      healthResponse.nodes.forEach((result) => {
        const key = nodeKey(result.clusterId, result.nodeId);
        const prev = next[key] ?? { agentStatus: 'unknown', unitStatus: 'unknown' };
        next[key] = { ...prev, agentStatus: result.status, message: result.message };
      });

      openSearchUnitResponse.nodes.forEach((result) => {
        const key = nodeKey(result.clusterId, result.nodeId);
        const prev = next[key] ?? { agentStatus: 'unknown', unitStatus: 'unknown' };
        next[key] = { ...prev, unitStatus: result.status, message: result.message ?? prev.message };
      });

      dataPrepperUnitResponse.nodes.forEach((result) => {
        const key = nodeKey(result.clusterId, result.nodeId);
        const prev = next[key] ?? { agentStatus: 'unknown', unitStatus: 'unknown' };
        next[key] = { ...prev, unitStatus: result.status, message: result.message ?? prev.message };
      });

      setStatusByNode(next);
      setLastRefresh(new Date().toISOString());
    },
    [http]
  );

  useEffect(() => {
    let canceled = false;
    const run = async () => {
      try {
        setIsBusy(true);
        const response = await http.get<{ fleet: FleetConfig }>(`${API_BASE_PATH}/fleet`);
        const nextFleet = response?.fleet ?? { clusters: [] };
        if (!canceled) {
          setFleet(nextFleet);
          setSavedFleetSerialized(JSON.stringify(nextFleet));
          await refreshStatuses(nextFleet);
        }
      } catch (error) {
        notifications.toasts.addDanger(`Failed to load fleet: ${String(error)}`);
      } finally {
        if (!canceled) {
          setIsBusy(false);
        }
      }
    };

    run();
    return () => {
      canceled = true;
    };
  }, [http, refreshStatuses, notifications]);

  useEffect(() => {
    if (!isFleetDirty) {
      return;
    }

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [isFleetDirty]);

  const persistFleet = useCallback(async (nextFleet: FleetConfig, successMessage = 'Fleet saved') => {
    try {
      setIsBusy(true);
      const response = await http.put<{ fleet: FleetConfig }>(`${API_BASE_PATH}/fleet`, {
        body: JSON.stringify({ fleet: nextFleet }),
      });
      setFleet(response.fleet);
      setSavedFleetSerialized(JSON.stringify(response.fleet));
      await refreshStatuses(response.fleet);
      notifications.toasts.addSuccess(successMessage);
    } catch (error) {
      notifications.toasts.addDanger(`Failed to save fleet: ${String(error)}`);
    } finally {
      setIsBusy(false);
    }
  }, [http, notifications, refreshStatuses]);

  const saveFleet = useCallback(async () => {
    await persistFleet(fleet);
  }, [fleet, persistFleet]);

  const refreshAll = useCallback(async () => {
    try {
      setIsBusy(true);
      await refreshStatuses(fleet);
      notifications.toasts.addSuccess('Statuses refreshed');
    } catch (error) {
      notifications.toasts.addDanger(`Failed to refresh statuses: ${String(error)}`);
    } finally {
      setIsBusy(false);
    }
  }, [fleet, notifications, refreshStatuses]);

  const runAction = useCallback(
    async (
      action: UnitAction,
      clusterId?: string,
      clusterType?: ClusterType,
      nodeIds?: string[]
    ) => {
      try {
        setIsBusy(true);
        const targetTypes = clusterType
          ? [clusterType]
          : (Array.from(
              new Set(fleet.clusters.map((cluster) => cluster.type ?? 'opensearch'))
            ) as ClusterType[]);

        const responses = await Promise.all(
          targetTypes.map(async (type) => {
            const response = await http.post<{ results: NodeActionResult[] }>(
              `${API_BASE_PATH}/v1/units/${UNIT_BY_CLUSTER_TYPE[type]}/${action}`,
              {
                body: JSON.stringify({
                  ...(clusterId ? { clusterId } : {}),
                  ...(nodeIds && nodeIds.length > 0 ? { nodeIds } : {}),
                }),
              }
            );
            return response.results;
          })
        );

        const allResults = responses.flat();
        if (allResults.length === 0) {
          notifications.toasts.addWarning('No nodes matched the action target.');
          return;
        }
        const accepted = allResults.filter((result) => result.accepted).length;
        const returnedJobIds = allResults.filter((result) => Boolean(result.jobId)).length;
        notifications.toasts.addSuccess(
          `${action.toUpperCase()} sent to ${accepted}/${allResults.length} nodes (${returnedJobIds} job IDs)`
        );
        await refreshStatuses(fleet);
      } catch (error) {
        notifications.toasts.addDanger(`Failed to run ${action}: ${String(error)}`);
      } finally {
        setIsBusy(false);
      }
    },
    [fleet, http, notifications, refreshStatuses]
  );

  const hasFleet = useMemo(() => fleet.clusters.length > 0, [fleet.clusters.length]);

  return (
    <EuiPage className="devUtilsPage" restrictWidth={1200}>
      <EuiPageBody component="main">
        <EuiPageHeader
          pageTitle={PLUGIN_NAME}
          description="Manage OpenSearch/Data Prepper units and per-node managed files across a fleet."
        />

        <EuiPageContent>
          <EuiPageContentBody>
            <EuiFlexGroup gutterSize="s" responsive={false} wrap>
              <EuiFlexItem grow={false}>
                <EuiButton fill iconType="save" onClick={saveFleet} isLoading={isBusy}>
                  {isFleetDirty ? 'Save fleet (unsaved)' : 'Save fleet'}
                </EuiButton>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButton iconType="refresh" onClick={refreshAll} isLoading={isBusy}>
                  Refresh status
                </EuiButton>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButton iconType="play" onClick={() => runAction('start')} isLoading={isBusy}>
                  Start all
                </EuiButton>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButton
                  color="warning"
                  iconType="refresh"
                  onClick={() => runAction('restart')}
                  isLoading={isBusy}
                >
                  Restart all
                </EuiButton>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButton
                  color="danger"
                  iconType="cross"
                  onClick={() => runAction('stop')}
                  isLoading={isBusy}
                >
                  Stop all
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>

            <EuiSpacer size="s" />
            {lastRefresh ? <EuiText size="s">Last refresh: {lastRefresh}</EuiText> : null}
            <EuiSpacer />
            {isFleetDirty ? (
              <>
                <EuiCallOut title="Unsaved fleet changes" color="warning" iconType="save">
                  You have unsaved changes. Click &quot;Save fleet&quot; before reloading or leaving this page.
                </EuiCallOut>
                <EuiSpacer />
              </>
            ) : null}

            {!hasFleet ? (
              <EuiCallOut title="No clusters configured" color="warning" iconType="alert">
                Add a cluster (OpenSearch or Data Prepper), configure node agent and managed files, then
                save.
                <EuiSpacer size="s" />
                <EuiButton
                  size="s"
                  iconType="plusInCircle"
                  onClick={() => setFleet((prev) => ({ clusters: [...prev.clusters, createCluster()] }))}
                >
                  Add first cluster
                </EuiButton>
              </EuiCallOut>
            ) : null}

            {fleet.clusters.map((cluster) => {
              const clusterType = cluster.type ?? 'opensearch';
              const isCollapsed = collapsedClusters[cluster.id] ?? false;

              return (
                <EuiPanel key={cluster.id} paddingSize="m" className="devUtilsClusterPanel">
                  <EuiFlexGroup gutterSize="s" alignItems="center">
                  <EuiFlexItem grow={2}>
                    <EuiFieldText
                      value={cluster.name}
                      onChange={(event) => {
                        const value = event.target.value;
                        updateCluster(cluster.id, (current) => ({ ...current, name: value }));
                      }}
                      placeholder="Cluster name"
                    />
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiSelect
                      options={CLUSTER_TYPE_OPTIONS}
                      value={clusterType}
                      onChange={(event) => {
                        const value = event.target.value as ClusterType;
                        updateCluster(cluster.id, (current) => ({ ...current, type: value }));
                      }}
                    />
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiButton
                      size="s"
                      iconType="play"
                      onClick={() => runAction('start', cluster.id, clusterType)}
                      isLoading={isBusy}
                    >
                      Start
                    </EuiButton>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiButton
                      size="s"
                      color="warning"
                      iconType="refresh"
                      onClick={() => runAction('restart', cluster.id, clusterType)}
                      isLoading={isBusy}
                    >
                      Restart
                    </EuiButton>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiButton
                      size="s"
                      color="danger"
                      iconType="cross"
                      onClick={() => runAction('stop', cluster.id, clusterType)}
                      isLoading={isBusy}
                    >
                      Stop
                    </EuiButton>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiButtonIcon
                      iconType={isCollapsed ? 'arrowRight' : 'arrowDown'}
                      aria-label={isCollapsed ? 'Expand cluster panel' : 'Collapse cluster panel'}
                      title={isCollapsed ? 'Expand cluster' : 'Collapse cluster'}
                      onClick={() => toggleClusterCollapsed(cluster.id)}
                    />
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiButtonIcon
                      iconType="trash"
                      color="danger"
                      aria-label={`Remove cluster ${cluster.name || cluster.id}`}
                      title="Remove cluster"
                      onClick={() =>
                        setFleet((prev) => ({
                          clusters: prev.clusters.filter((current) => current.id !== cluster.id),
                        }))
                      }
                    />
                  </EuiFlexItem>
                </EuiFlexGroup>

                {!isCollapsed ? (
                  <>
                    <EuiSpacer size="m" />
                    <EuiTitle size="xs">
                      <h4>Nodes</h4>
                    </EuiTitle>
                    <EuiSpacer size="s" />

                  {cluster.nodes.map((node) => {
                    const currentStatus = statusByNode[nodeKey(cluster.id, node.id)] ?? {
                      agentStatus: 'unknown',
                      unitStatus: 'unknown',
                    };
                    const managedFileKey = nodeKey(cluster.id, node.id);
                    const managedFileDraft = managedFileDraftByNode[managedFileKey] ?? '';
                    const managedFiles = node.managedFiles ?? [];

                    return (
                      <EuiPanel key={node.id} paddingSize="s" color="subdued" className="devUtilsNodePanel">
                        <EuiFlexGroup gutterSize="s" alignItems="center">
                          <EuiFlexItem grow={2}>
                            <EuiFieldText
                              value={node.name}
                              onChange={(event) => {
                                const value = event.target.value;
                                updateCluster(cluster.id, (current) => ({
                                  ...current,
                                  nodes: current.nodes.map((candidate) =>
                                    candidate.id === node.id
                                      ? { ...candidate, name: value }
                                      : candidate
                                  ),
                                }));
                              }}
                              placeholder="Node name"
                            />
                          </EuiFlexItem>
                          <EuiFlexItem grow={3}>
                            <EuiFieldText
                              value={node.agent?.host ?? ''}
                              onChange={(event) => {
                                const value = event.target.value;
                                updateCluster(cluster.id, (current) => ({
                                  ...current,
                                  nodes: current.nodes.map((candidate) =>
                                    candidate.id === node.id
                                      ? {
                                          ...candidate,
                                          agent: {
                                            ...(candidate.agent ?? { host: '', port: 9600 }),
                                            host: value,
                                          },
                                        }
                                      : candidate
                                  ),
                                }));
                              }}
                              placeholder="Agent host (IP / hostname)"
                            />
                          </EuiFlexItem>
                          <EuiFlexItem grow={1}>
                            <EuiFieldNumber
                              value={node.agent?.port ?? 9600}
                              min={1}
                              max={65535}
                              placeholder="Agent port"
                              onChange={(event) => {
                                const value = Number(event.target.value);
                                updateCluster(cluster.id, (current) => ({
                                  ...current,
                                  nodes: current.nodes.map((candidate) =>
                                    candidate.id === node.id
                                      ? {
                                          ...candidate,
                                          agent: {
                                            ...(candidate.agent ?? { host: '', port: 9600 }),
                                            port:
                                              Number.isFinite(value) && value > 0
                                                ? value
                                                : (candidate.agent?.port ?? 9600),
                                          },
                                        }
                                      : candidate
                                  ),
                                }));
                              }}
                            />
                          </EuiFlexItem>
                          <EuiFlexItem grow={false}>
                            <EuiButtonIcon
                              iconType="play"
                              aria-label={`Start node ${node.name || node.id}`}
                              title="Start node"
                              isDisabled={isBusy}
                              onClick={() => runAction('start', cluster.id, clusterType, [node.id])}
                            />
                          </EuiFlexItem>
                          <EuiFlexItem grow={false}>
                            <EuiButtonIcon
                              iconType="refresh"
                              aria-label={`Restart node ${node.name || node.id}`}
                              title="Restart node"
                              isDisabled={isBusy}
                              onClick={() => runAction('restart', cluster.id, clusterType, [node.id])}
                            />
                          </EuiFlexItem>
                          <EuiFlexItem grow={false}>
                            <EuiButtonIcon
                              iconType="cross"
                              color="danger"
                              aria-label={`Stop node ${node.name || node.id}`}
                              title="Stop node"
                              isDisabled={isBusy}
                              onClick={() => runAction('stop', cluster.id, clusterType, [node.id])}
                            />
                          </EuiFlexItem>
                          <EuiFlexItem grow={false}>
                            <EuiButtonIcon
                              iconType="trash"
                              color="danger"
                              aria-label={`Remove node ${node.name || node.id}`}
                              title="Remove node"
                              onClick={() =>
                                updateCluster(cluster.id, (current) => ({
                                  ...current,
                                  nodes: current.nodes.filter((candidate) => candidate.id !== node.id),
                                }))
                              }
                            />
                          </EuiFlexItem>
                        </EuiFlexGroup>

                        <EuiSpacer size="s" />
                        <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
                          <EuiFlexItem grow={false}>
                            <EuiBadge color={getStatusColor(currentStatus.agentStatus)}>
                              agent: {currentStatus.agentStatus}
                            </EuiBadge>
                          </EuiFlexItem>
                          <EuiFlexItem grow={false}>
                            <EuiBadge color={getStatusColor(currentStatus.unitStatus)}>
                              unit ({clusterType}): {currentStatus.unitStatus}
                            </EuiBadge>
                          </EuiFlexItem>
                        </EuiFlexGroup>
                        <EuiSpacer size="m" />
                        <EuiTitle size="xxs">
                          <h5>Managed files</h5>
                        </EuiTitle>
                        <EuiSpacer size="s" />
                        <EuiFlexGroup gutterSize="s" alignItems="center">
                          <EuiFlexItem grow={4}>
                            <EuiFieldText
                              value={managedFileDraft}
                              placeholder="/absolute/path/to/file.yml"
                              onChange={(event) => {
                                const value = event.target.value;
                                setManagedFileDraftByNode((prev) => ({
                                  ...prev,
                                  [managedFileKey]: value,
                                }));
                              }}
                            />
                          </EuiFlexItem>
                          <EuiFlexItem grow={false}>
                            <EuiButton
                              size="s"
                              iconType="plusInCircle"
                              onClick={() => addManagedFile(cluster.id, node.id)}
                            >
                              Add file
                            </EuiButton>
                          </EuiFlexItem>
                        </EuiFlexGroup>
                        <EuiSpacer size="s" />
                        {managedFiles.length === 0 ? (
                          <EuiText size="s" color="subdued">
                            No managed files configured for this node.
                          </EuiText>
                        ) : null}
                        {managedFiles.map((path) => (
                          <React.Fragment key={path}>
                            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                              <EuiFlexItem grow={4}>
                                <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                                  <EuiFlexItem grow={false}>
                                    <EuiIcon
                                      type={getManagedFileIconType(path)}
                                      title={path.toLowerCase().endsWith('.yml') ? 'Config file' : 'File'}
                                    />
                                  </EuiFlexItem>
                                  <EuiFlexItem>
                                    <EuiText size="s">{path}</EuiText>
                                  </EuiFlexItem>
                                </EuiFlexGroup>
                              </EuiFlexItem>
                              <EuiFlexItem grow={false}>
                                <EuiButton size="s" iconType="pencil" onClick={() => openConfigEditor(cluster, node, path)}>
                                  Edit file
                                </EuiButton>
                              </EuiFlexItem>
                              <EuiFlexItem grow={false}>
                                <EuiButtonIcon
                                  iconType="trash"
                                  color="danger"
                                  aria-label={`Remove managed file ${path}`}
                                  title="Remove managed file"
                                  onClick={() => removeManagedFile(cluster.id, node.id, path)}
                                />
                              </EuiFlexItem>
                            </EuiFlexGroup>
                            <EuiSpacer size="s" />
                          </React.Fragment>
                        ))}
                      </EuiPanel>
                    );
                  })}

                    <EuiSpacer size="s" />
                    <EuiButtonEmpty
                      onClick={() =>
                        updateCluster(cluster.id, (current) => ({
                          ...current,
                          nodes: [...current.nodes, createNode()],
                        }))
                      }
                    >
                      Add node
                    </EuiButtonEmpty>
                  </>
                ) : null}
                </EuiPanel>
              );
            })}

            {hasFleet ? (
              <>
                <EuiSpacer size="s" />
                <EuiButtonEmpty
                  iconType="plusInCircle"
                  onClick={() => setFleet((prev) => ({ clusters: [...prev.clusters, createCluster()] }))}
                >
                  Add cluster
                </EuiButtonEmpty>
              </>
            ) : null}

            {configEditor ? (
              <EuiOverlayMask>
                <EuiModal onClose={closeConfigEditor} maxWidth="90vw">
                  <EuiModalHeader>
                    <EuiModalHeaderTitle>
                      <h2>
                        {configEditor.path} - {configEditor.nodeName}
                      </h2>
                    </EuiModalHeaderTitle>
                  </EuiModalHeader>
                  <EuiModalBody>
                    {isConfigEditorLoading ? (
                      <>
                        <EuiText size="s">Loading file from node agent...</EuiText>
                        <EuiSpacer size="m" />
                      </>
                    ) : null}
                    <EuiCodeEditor
                      mode="yaml"
                      theme="textmate"
                      width="100%"
                      height="70vh"
                      value={configEditorValue}
                      onChange={setConfigEditorValue}
                      setOptions={{
                        showPrintMargin: false,
                        tabSize: 2,
                        useSoftTabs: true,
                        wrap: true,
                        showLineNumbers: true,
                        fontSize: 13,
                        highlightActiveLine: true,
                        scrollBeyondLastLine: false,
                        readOnly: isConfigEditorLoading || isConfigEditorSaving,
                      }}
                    />
                  </EuiModalBody>
                  <EuiModalFooter>
                    <EuiButtonEmpty onClick={closeConfigEditor} isDisabled={isConfigEditorSaving}>
                      Cancel
                    </EuiButtonEmpty>
                    <EuiButton fill iconType="save" onClick={saveConfigEditor} isLoading={isConfigEditorSaving}>
                      Apply
                    </EuiButton>
                  </EuiModalFooter>
                </EuiModal>
              </EuiOverlayMask>
            ) : null}
          </EuiPageContentBody>
        </EuiPageContent>
      </EuiPageBody>
    </EuiPage>
  );
};
