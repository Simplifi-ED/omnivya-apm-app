import React from 'react';
import { PluginPage } from '@grafana/runtime';
import { Stack, Tab, TabContent, TabsBar, Text, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2, PageLayoutType } from '@grafana/data';
import { css } from '@emotion/css';
import { useSearchParams } from 'react-router-dom';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { HeaderTimeControls } from '../../components/HeaderTimeControls';
import { AnalyticsFilterBar } from '../../components/analytics/AnalyticsFilterBar';
import { useUrlParams } from '../../utils/useUrlState';
import TrendsPage from './TrendsPage';
import FunnelsPage from './FunnelsPage';
import RetentionPage from './RetentionPage';
import PathsPage from './PathsPage';
import EventsPage from './EventsPage';
import PersonsPage from './PersonsPage';

export type AnalyticsTabId = 'trends' | 'funnels' | 'retention' | 'paths' | 'events' | 'persons';

const TABS: Array<{
  id: AnalyticsTabId;
  label: string;
  icon: 'chart-line' | 'filter' | 'table' | 'share-alt' | 'list-ul' | 'users-alt';
}> = [
  { id: 'trends', label: 'Trends', icon: 'chart-line' },
  { id: 'funnels', label: 'Funnels', icon: 'filter' },
  { id: 'retention', label: 'Retention', icon: 'table' },
  { id: 'paths', label: 'Paths', icon: 'share-alt' },
  { id: 'events', label: 'Events', icon: 'list-ul' },
  { id: 'persons', label: 'Persons', icon: 'users-alt' },
];

const VALID_TABS = new Set<AnalyticsTabId>(TABS.map((t) => t.id));

export function AnalyticsPage({ defaultTab = 'trends' }: { defaultTab?: AnalyticsTabId }) {
  const styles = useStyles2(getStyles);
  const [searchParams] = useSearchParams();
  const setUrlParams = useUrlParams();

  const rawTab = searchParams.get('tab') as AnalyticsTabId | null;
  const activeTab: AnalyticsTabId = rawTab && VALID_TABS.has(rawTab) ? rawTab : defaultTab;

  const setTab = (next: AnalyticsTabId) => {
    setUrlParams({ tab: next }, { replace: true });
  };

  return (
    <PluginPage layout={PageLayoutType.Canvas}>
      <Stack direction="column" gap={2}>
        <div className={styles.header}>
          <Text element="h2" variant="h2">
            Analytics
          </Text>
          <HeaderTimeControls />
        </div>

        <TabsBar>
          {TABS.map((tab) => (
            <Tab
              key={tab.id}
              label={tab.label}
              icon={tab.icon}
              active={activeTab === tab.id}
              onChangeTab={() => setTab(tab.id)}
            />
          ))}
        </TabsBar>

        <div className={styles.filterStrip}>
          <AnalyticsFilterBar showTimeControls={false} />
        </div>

        <TabContent className={styles.content}>
          <ErrorBoundary label={`Analytics ${activeTab}`} resetKeys={[activeTab]}>
            {activeTab === 'trends' && <TrendsPage embedded />}
            {activeTab === 'funnels' && <FunnelsPage embedded />}
            {activeTab === 'retention' && <RetentionPage embedded />}
            {activeTab === 'paths' && <PathsPage embedded />}
            {activeTab === 'events' && <EventsPage embedded />}
            {activeTab === 'persons' && <PersonsPage embedded />}
          </ErrorBoundary>
        </TabContent>
      </Stack>
    </PluginPage>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  header: css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: ${theme.spacing(1.5)};
  `,
  filterStrip: css`
    padding: ${theme.spacing(0.5, 0)};
  `,
  content: css`
    padding-top: ${theme.spacing(0.5)};
  `,
});

export default AnalyticsPage;
