import React from 'react';
import { Tab, TabsBar } from '@grafana/ui';
import { ROUTES } from '../constants';
import { useAppNavigate } from '../utils/navigation';

export type MonitoringTab = 'services' | 'jobs' | 'capacity' | 'slos';
export type TopologyTab = 'service-map' | 'dependencies';

export function MonitoringTabs({ active }: { active: MonitoringTab }) {
  const navigate = useAppNavigate();

  return (
    <TabsBar>
      <Tab label="Services" icon="apps" active={active === 'services'} onChangeTab={() => navigate(ROUTES.Services)} />
      <Tab label="Jobs" icon="calendar-alt" active={active === 'jobs'} onChangeTab={() => navigate(ROUTES.Jobs)} />
      <Tab label="Capacity" icon="cube" active={active === 'capacity'} onChangeTab={() => navigate(ROUTES.Capacity)} />
      <Tab label="SLOs" icon="shield" active={active === 'slos'} onChangeTab={() => navigate(ROUTES.SLOs)} />
    </TabsBar>
  );
}

export function TopologyTabs({ active }: { active: TopologyTab }) {
  const navigate = useAppNavigate();

  return (
    <TabsBar>
      <Tab
        label="Service Map"
        icon="sitemap"
        active={active === 'service-map'}
        onChangeTab={() => navigate(ROUTES.ServiceMap)}
      />
      <Tab
        label="Dependencies"
        icon="plug"
        active={active === 'dependencies'}
        onChangeTab={() => navigate(ROUTES.Dependencies)}
      />
    </TabsBar>
  );
}
