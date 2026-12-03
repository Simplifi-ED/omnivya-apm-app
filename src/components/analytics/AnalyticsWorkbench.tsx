import React from 'react';
import { Text, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2 } from '@grafana/data';
import { css } from '@emotion/css';

export interface AnalyticsPanelCardProps {
  title: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

/** Grafana-styled panel container with a compact header and 1px border. */
export function AnalyticsPanelCard({ title, actions, children }: AnalyticsPanelCardProps) {
  const styles = useStyles2(getStyles);
  return (
    <section className={styles.panel}>
      <div className={styles.panelHeader}>
        <Text element="h3" variant="h6">
          {title}
        </Text>
        {actions && <div className={styles.panelActions}>{actions}</div>}
      </div>
      <div className={styles.panelBody}>{children}</div>
    </section>
  );
}

export interface AnalyticsWorkbenchProps {
  builderTitle?: string;
  builderActions?: React.ReactNode;
  builder: React.ReactNode;
  layout?: 'left' | 'top';
  children: React.ReactNode;
}

/** Two-zone analytics layout pairing a query builder panel with visualization panels. */
export function AnalyticsWorkbench({
  builderTitle = 'Query builder',
  builderActions,
  builder,
  layout = 'left',
  children,
}: AnalyticsWorkbenchProps) {
  const styles = useStyles2(getStyles);
  return (
    <div className={layout === 'left' ? styles.leftGrid : styles.topStack}>
      <div className={styles.builderCol}>
        <AnalyticsPanelCard title={builderTitle} actions={builderActions}>
          {builder}
        </AnalyticsPanelCard>
      </div>
      <div className={styles.vizCol}>{children}</div>
    </div>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  leftGrid: css`
    display: grid;
    grid-template-columns: 1fr;
    gap: ${theme.spacing(2)};
    align-items: start;
    @media (min-width: 1024px) {
      grid-template-columns: 340px minmax(0, 1fr);
    }
  `,
  topStack: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(2)};
  `,
  builderCol: css`
    min-width: 0;
  `,
  vizCol: css`
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(2)};
  `,
  panel: css`
    background: ${theme.colors.background.primary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    min-width: 0;
  `,
  panelHeader: css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: ${theme.spacing(1)};
    padding: ${theme.spacing(1, 1.5)};
    border-bottom: 1px solid ${theme.colors.border.weak};
    background: ${theme.colors.background.secondary};
  `,
  panelActions: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
  `,
  panelBody: css`
    padding: ${theme.spacing(1.5)};
  `,
});
