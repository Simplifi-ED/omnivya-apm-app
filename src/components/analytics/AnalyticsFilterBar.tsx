import React, { useMemo } from 'react';
import { Combobox, RadioButtonGroup, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2 } from '@grafana/data';
import { css } from '@emotion/css';
import { useSearchParams } from 'react-router-dom';
import { AnalyticsPlatform } from '../../api/productAnalytics';
import { HeaderTimeControls } from '../HeaderTimeControls';
import { useCapabilities } from '../../utils/capabilities';
import { useUrlParams } from '../../utils/useUrlState';
import { sanitizeParam } from '../../utils/navigation';

export interface AnalyticsFilterBarProps {
  onRefresh?: () => void;
  isLoading?: boolean;
  children?: React.ReactNode;
}

const PLATFORM_OPTIONS: Array<{ label: string; value: AnalyticsPlatform }> = [
  { label: 'All', value: '' },
  { label: 'Web', value: 'web' },
  { label: 'Server', value: 'server' },
];

export function useAnalyticsGlobalFilters(): {
  environment: string;
  platform: AnalyticsPlatform;
} {
  const [searchParams] = useSearchParams();
  const environment = sanitizeParam(searchParams.get('environment') ?? '');
  const rawPlatform = searchParams.get('platform') ?? '';
  const platform: AnalyticsPlatform = rawPlatform === 'web' || rawPlatform === 'server' ? rawPlatform : '';
  return { environment, platform };
}

export function AnalyticsFilterBar({ onRefresh, isLoading, children }: AnalyticsFilterBarProps) {
  const styles = useStyles2(getStyles);
  const { caps } = useCapabilities();
  const setUrlParams = useUrlParams();
  const { environment, platform } = useAnalyticsGlobalFilters();

  const envOptions = useMemo(
    () => (caps?.environments ?? []).map((e) => ({ label: e, value: e })),
    [caps?.environments]
  );

  return (
    <div className={styles.bar}>
      <div className={styles.group}>
        <HeaderTimeControls onRefresh={onRefresh} isLoading={isLoading} />
        {envOptions.length > 0 && (
          <Combobox
            options={envOptions}
            value={environment || null}
            onChange={(v) => setUrlParams({ environment: v?.value || null }, { replace: true })}
            placeholder="All environments"
            width={22}
            isClearable
          />
        )}
        <RadioButtonGroup
          size="sm"
          options={PLATFORM_OPTIONS}
          value={platform}
          onChange={(v) => setUrlParams({ platform: v || null }, { replace: true })}
        />
      </div>
      {children && <div className={styles.group}>{children}</div>}
    </div>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  bar: css`
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: ${theme.spacing(1.5)};
    padding: ${theme.spacing(1.5)};
    margin-bottom: ${theme.spacing(2)};
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
  `,
  group: css`
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: ${theme.spacing(1)};
  `,
});
