import {
  AppMountParameters,
  CoreSetup,
  CoreStart,
  DEFAULT_APP_CATEGORIES,
  Plugin,
} from '../../../src/core/public';
import { PLUGIN_ID, PLUGIN_NAME } from '../common';
import { FleetManagementPluginSetup, FleetManagementPluginStart } from './types';

import './index.scss';

export class FleetManagementPlugin
  implements Plugin<FleetManagementPluginSetup, FleetManagementPluginStart> {
  public setup(core: CoreSetup): FleetManagementPluginSetup {
    core.application.register({
      id: PLUGIN_ID,
      title: PLUGIN_NAME,
      order: 9100,
      category: DEFAULT_APP_CATEGORIES.management,
      async mount(params: AppMountParameters) {
        const { renderApp } = await import('./application');
        const [coreStart] = await core.getStartServices();
        return renderApp(coreStart, params);
      },
    });

    return {};
  }

  public start(_core: CoreStart): FleetManagementPluginStart {
    return {};
  }

  public stop() {}
}
