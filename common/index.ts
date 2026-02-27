export const PLUGIN_ID = 'fleetManagement';
export const PLUGIN_NAME = 'Fleet Management';
export const API_BASE_PATH = '/api/fleet_management';
export const FLEET_SAVED_OBJECT_TYPE = 'fleet-management';
export const FLEET_SAVED_OBJECT_ID = 'default';

export type ClusterType = 'opensearch' | 'dataprepper';
export const CLUSTER_TYPES: ClusterType[] = ['opensearch', 'dataprepper'];
export const UNIT_BY_CLUSTER_TYPE: Record<ClusterType, string> = {
  opensearch: 'opensearch',
  dataprepper: 'data-prepper',
};

export type UnitAction = 'start' | 'stop' | 'restart';
export type UnitStatus = 'active' | 'inactive' | 'dead' | 'unknown';
export type AgentStatus = 'healthy' | 'unhealthy' | 'dead' | 'unknown';

export interface FleetNodeAgent {
  host: string;
  port: number;
}

export interface FleetNode {
  id: string;
  name: string;
  agent: FleetNodeAgent;
  managedFiles: string[];
}

export interface FleetCluster {
  id: string;
  name: string;
  type: ClusterType;
  nodes: FleetNode[];
}

export interface FleetConfig {
  clusters: FleetCluster[];
}

export interface AgentHealthResult {
  clusterId: string;
  nodeId: string;
  status: AgentStatus;
  message?: string;
}

export interface UnitStatusResult {
  clusterId: string;
  nodeId: string;
  status: UnitStatus;
  message?: string;
}

export interface NodeActionResult {
  clusterId: string;
  nodeId: string;
  action: UnitAction;
  accepted: boolean;
  jobId?: string;
  error?: string;
}
