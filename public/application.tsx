import React from 'react';
import ReactDOM from 'react-dom';
import { AppMountParameters, CoreStart } from '../../../src/core/public';
import { FleetManagementApp } from './components/app';

export const renderApp = (coreStart: CoreStart, { element }: AppMountParameters) => {
  ReactDOM.render(
    <FleetManagementApp http={coreStart.http} notifications={coreStart.notifications} />,
    element
  );

  return () => ReactDOM.unmountComponentAtNode(element);
};
