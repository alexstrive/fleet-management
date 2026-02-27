import {
  CoreSetup,
  CoreStart,
  Logger,
  Plugin,
  PluginInitializerContext,
  SavedObjectsType,
} from '../../../src/core/server';
import { FLEET_SAVED_OBJECT_TYPE } from '../common';
import { defineRoutes } from './routes';
import { FleetManagementPluginSetup, FleetManagementPluginStart } from './types';

const fleetSavedObjectType: SavedObjectsType = {
  name: FLEET_SAVED_OBJECT_TYPE,
  hidden: false,
  namespaceType: 'single',
  mappings: {
    properties: {
      fleet: {
        type: 'text',
        index: false,
      },
    },
  },
  migrations: {},
};

export class FleetManagementPlugin
  implements Plugin<FleetManagementPluginSetup, FleetManagementPluginStart> {
  private readonly logger: Logger;

  constructor(initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
  }

  public setup(core: CoreSetup): FleetManagementPluginSetup {
    core.savedObjects.registerType(fleetSavedObjectType);
    const router = core.http.createRouter();
    defineRoutes(router, this.logger);
    return {};
  }

  public start(_core: CoreStart): FleetManagementPluginStart {
    return {};
  }

  public stop() {}
}
