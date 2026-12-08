import React from 'react';
import { Drawer, Stack, Text, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2 } from '@grafana/data';
import { css } from '@emotion/css';
import { BulletGraph } from '../../../../components/BulletGraph';
import { VITAL_DEFS } from '../constants';
import { IssuesTable } from './IssuesTable';
import type { PagePerfRow } from './PagePerformanceTable';

interface RouteDetailDrawerProps {
  pageId: string;
  row?: PagePerfRow;
  namespace: string;
  service: string;
  environment?: string;
  onClose: () => void;
}

export function RouteDetailDrawer({ pageId, row, namespace, service, environment, onClose }: RouteDetailDrawerProps) {
  const styles = useStyles2(getStyles);

  return (
    <Drawer
      title={`Route: ${pageId}`}
      subtitle={`${namespace ? `${namespace}/` : ''}${service}`}
      onClose={onClose}
      size="lg"
    >
      <Stack direction="column" gap={3}>
        <div className={styles.vitalsGrid}>
          {VITAL_DEFS.map((def) => (
            <BulletGraph
              key={def.key}
              value={row?.[def.key] ?? null}
              thresholds={def.thresholds}
              label={def.label}
              description={def.description}
              tooltip={def.tooltip}
              unit={def.unit}
              decimals={def.decimals}
            />
          ))}
        </div>

        <div>
          <Text element="h4" variant="h4">
            Browser Issues
          </Text>
          <div className={styles.issuesWrap}>
            <IssuesTable namespace={namespace} service={service} environment={environment} compact />
          </div>
        </div>
      </Stack>
    </Drawer>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  vitalsGrid: css`
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: ${theme.spacing(1)};
  `,
  issuesWrap: css`
    margin-top: ${theme.spacing(1)};
  `,
});
