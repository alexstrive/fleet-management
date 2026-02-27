import { PluginInitializerContext } from '../../../src/core/public';
import { FleetManagementPlugin } from './plugin';

export function plugin(_initializerContext: PluginInitializerContext) {
  return new FleetManagementPlugin();
}

export { FleetManagementPluginSetup, FleetManagementPluginStart } from './types';
