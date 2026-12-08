import React from 'react';
import { Alert, Stack, Text, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2 } from '@grafana/data';
import { css } from '@emotion/css';
import { useServiceAlias } from '../../../../utils/datasources';

interface FrontendSettingsPanelProps {
  namespace: string;
  service: string;
}

export function FrontendSettingsPanel({ namespace, service }: FrontendSettingsPanelProps) {
  const styles = useStyles2(getStyles);
  const alias = useServiceAlias(service);

  return (
    <Stack direction="column" gap={2}>
      <div className={styles.card}>
        <Text element="h4" variant="h4">
          Application Identity
        </Text>
        <p className={styles.meta}>
          Service: <strong>{namespace ? `${namespace}/${service}` : service}</strong>
          {alias !== service && (
            <>
              {' '}
              (mapped browser service: <strong>{alias}</strong>)
            </>
          )}
        </p>
      </div>

      <Alert severity="info" title="Browser Instrumentation">
        <p>
          Collect Core Web Vitals, JavaScript exceptions, user actions, and session replays using{' '}
          <a href="https://grafana.com/docs/faro-web-sdk/latest/" target="_blank" rel="noopener noreferrer">
            Grafana Faro Web SDK
          </a>
          ,{' '}
          <a
            href="https://opentelemetry.io/docs/languages/js/getting-started/browser/"
            target="_blank"
            rel="noopener noreferrer"
          >
            OpenTelemetry Browser
          </a>
          , or <code>@hyperdx/browser</code>.
        </p>
      </Alert>

      <Alert severity="info" title="Source Maps">
        <p>
          Source map diagnostics run automatically inside the exception drawer for any minified stack frame. Ensure{' '}
          <code>{'//# sourceMappingURL=...'}</code> comments and matching <code>.map</code> files are reachable on your
          asset CDN.
        </p>
      </Alert>
    </Stack>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  card: css`
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    padding: ${theme.spacing(2)};
  `,
  meta: css`
    margin: ${theme.spacing(1, 0, 0)};
    color: ${theme.colors.text.secondary};
  `,
});
