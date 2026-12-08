import React from 'react';
import { Tab, TabsBar } from '@grafana/ui';
import { ROUTES } from '../constants';
import { useAppNavigate } from '../utils/navigation';

export type MonitoringTab = 'services' | 'jobs' | 'capacity' | 'slos';
export type TopologyTab = 'service-map' | 'dependencies';

export function MonitoringTabs({ active }: { active: MonitoringTab }) {
  const navigate = useAppNavigate();
  const navigateTab = (path: string) =>
    navigate(path, undefined, {
      viewTransition: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    });

  return (
    <TabsBar>
      <Tab
        label="Services"
        icon="apps"
        active={active === 'services'}
        onChangeTab={() => navigateTab(ROUTES.Services)}
      />
      <Tab label="Jobs" icon="calendar-alt" active={active === 'jobs'} onChangeTab={() => navigateTab(ROUTES.Jobs)} />
      <Tab
        label="Capacity"
        icon="cube"
        active={active === 'capacity'}
        onChangeTab={() => navigateTab(ROUTES.Capacity)}
      />
      <Tab label="SLOs" icon="shield" active={active === 'slos'} onChangeTab={() => navigateTab(ROUTES.SLOs)} />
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
