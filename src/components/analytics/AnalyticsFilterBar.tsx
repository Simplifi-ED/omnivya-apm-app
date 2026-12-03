import React, { useMemo } from 'react';
import { Combobox, RadioButtonGroup, Stack } from '@grafana/ui';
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
  const { caps } = useCapabilities();
  const setUrlParams = useUrlParams();
  const { environment, platform } = useAnalyticsGlobalFilters();

  const envOptions = useMemo(
    () => (caps?.environments ?? []).map((e) => ({ label: e, value: e })),
    [caps?.environments]
  );

  return (
    <Stack direction="row" gap={1} alignItems="center" wrap="wrap">
      {envOptions.length > 0 && (
        <Combobox
          options={envOptions}
          value={environment || null}
          onChange={(v) => setUrlParams({ environment: v?.value || null }, { replace: true })}
          placeholder="All environments"
          width={20}
          isClearable
        />
      )}
      <RadioButtonGroup
        size="sm"
        options={PLATFORM_OPTIONS}
        value={platform}
        onChange={(v) => setUrlParams({ platform: v || null }, { replace: true })}
      />
      <HeaderTimeControls onRefresh={onRefresh} isLoading={isLoading} />
      {children}
    </Stack>
  );
}
