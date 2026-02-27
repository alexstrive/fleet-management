import { PluginInitializerContext } from '../../../src/core/server';
import { FleetManagementPlugin } from './plugin';

export function plugin(initializerContext: PluginInitializerContext) {
  return new FleetManagementPlugin(initializerContext);
}

export { FleetManagementPluginSetup, FleetManagementPluginStart } from './types';
