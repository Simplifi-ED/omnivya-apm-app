import React from 'react';
import { Tooltip, Icon, useStyles2, useTheme2 } from '@grafana/ui';
import { GrafanaTheme2 } from '@grafana/data';
import { css } from '@emotion/css';
import { BulletGraph } from '../../../../components/BulletGraph';
import { VITAL_DEFS } from '../constants';

export interface FrontendKpiStripProps {
  vitals?: Record<string, number>;
  pageLoads?: number | null;
  jsErrors?: number | null;
  sessions?: number | null;
}

interface StatCardProps {
  label: string;
  value: number | null | undefined;
  tone?: 'primary' | 'danger' | 'neutral';
  tooltip?: string;
}

function formatCompactCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '-';
  }
  return Math.round(value).toLocaleString();
}

function StatCard({ label, value, tone = 'neutral', tooltip }: StatCardProps) {
  const styles = useStyles2(getStyles);
  const theme = useTheme2();

  const color =
    tone === 'primary'
      ? theme.colors.primary.text
      : tone === 'danger' && value && value > 0
        ? theme.colors.error.text
        : theme.colors.text.primary;

  return (
    <div className={styles.statCard} data-testid={`kpi-stat-${label.toLowerCase().replace(/\s+/g, '-')}`}>
      <div className={styles.statHeader}>
        <span className={styles.statLabel}>{label}</span>
        {tooltip && (
          <Tooltip content={tooltip}>
            <Icon name="info-circle" size="xs" className={styles.infoIcon} />
          </Tooltip>
        )}
      </div>
      <div className={styles.statValue} style={{ color }}>
        {formatCompactCount(value)}
      </div>
    </div>
  );
}

/**
 * Unified 8-card KPI + Core Web Vitals strip matching Grafana Cloud Frontend Observability:
 * Page Loads, JS errors, Sessions + 5 CWV BulletGraphs (TTFB, FCP, LCP, CLS, INP).
 */
export function FrontendKpiStrip({ vitals, pageLoads, jsErrors, sessions }: FrontendKpiStripProps) {
  const styles = useStyles2(getStyles);

  return (
    <div className={styles.grid} data-testid="frontend-kpi-strip">
      <StatCard
        label="Page Loads"
        value={pageLoads}
        tone="primary"
        tooltip="Total page load measurements recorded in the selected time range."
      />
      <StatCard
        label="JS errors"
        value={jsErrors}
        tone="danger"
        tooltip="Unhandled JavaScript exceptions and console errors captured from browsers."
      />
      <StatCard
        label="Sessions"
        value={sessions}
        tone="neutral"
        tooltip="Active browser sessions observed in the selected time range."
      />
      {VITAL_DEFS.map((def) => (
        <BulletGraph
          key={def.key}
          value={vitals?.[def.key] ?? null}
          thresholds={def.thresholds}
          label={def.label}
          description={def.description}
          tooltip={def.tooltip}
          unit={def.unit}
          decimals={def.decimals}
        />
      ))}
    </div>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  grid: css`
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: ${theme.spacing(1)};
  `,
  statCard: css`
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    padding: ${theme.spacing(1.5)};
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    min-height: 112px;
  `,
  statHeader: css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: ${theme.spacing(0.5)};
  `,
  statLabel: css`
    font-size: ${theme.typography.sm.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
    color: ${theme.colors.text.primary};
  `,
  infoIcon: css`
    color: ${theme.colors.text.secondary};
    cursor: help;
  `,
  statValue: css`
    font-size: 2rem;
    font-weight: ${theme.typography.fontWeightBold};
    font-variant-numeric: tabular-nums;
    line-height: 1.1;
    margin-top: ${theme.spacing(1)};
  `,
});
