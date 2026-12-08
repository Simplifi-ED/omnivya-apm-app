import React, { useMemo } from 'react';
import { Combobox, RadioButtonGroup, Stack } from '@grafana/ui';
import { useSearchParams } from 'react-router-dom';
import { AnalyticsPlatform, PropFilter } from '../../api/productAnalytics';
import { HeaderTimeControls } from '../HeaderTimeControls';
import { PropFilterEditor } from './PropFilterEditor';
import { useCapabilities } from '../../utils/capabilities';
import { useUrlParams } from '../../utils/useUrlState';
import { sanitizeParam } from '../../utils/navigation';

export interface AnalyticsFilterBarProps {
  onRefresh?: () => void;
  isLoading?: boolean;
  showTimeControls?: boolean;
  children?: React.ReactNode;
}

const PLATFORM_OPTIONS: Array<{ label: string; value: AnalyticsPlatform }> = [
  { label: 'All', value: '' },
  { label: 'Web', value: 'web' },
  { label: 'Server', value: 'server' },
];

const VALID_OPS = new Set<PropFilter['op']>(['=', '!=', 'contains', 'not_contains']);

function parseFiltersParam(raw: string | null): PropFilter[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (item): item is PropFilter =>
        Boolean(item) && typeof item.key === 'string' && typeof item.value === 'string' && VALID_OPS.has(item.op)
    );
  } catch {
    return [];
  }
}

export function useAnalyticsGlobalFilters(): {
  environment: string;
  platform: AnalyticsPlatform;
  filters: PropFilter[];
} {
  const [searchParams] = useSearchParams();
  const environment = sanitizeParam(searchParams.get('environment') ?? '');
  const rawPlatform = searchParams.get('platform') ?? '';
  const platform: AnalyticsPlatform = rawPlatform === 'web' || rawPlatform === 'server' ? rawPlatform : '';
  const rawFilters = searchParams.get('filters');
  const filters = useMemo(() => parseFiltersParam(rawFilters), [rawFilters]);
  return { environment, platform, filters };
}

export function AnalyticsFilterBar({
  onRefresh,
  isLoading,
  showTimeControls = true,
  children,
}: AnalyticsFilterBarProps) {
  const { caps } = useCapabilities();
  const setUrlParams = useUrlParams();
  const { environment, platform, filters } = useAnalyticsGlobalFilters();

  const envOptions = useMemo(
    () => (caps?.environments ?? []).map((e) => ({ label: e, value: e })),
    [caps?.environments]
  );

  const onFiltersChange = (next: PropFilter[]) => {
    setUrlParams({ filters: next.length > 0 ? JSON.stringify(next) : null }, { replace: true });
  };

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
      <PropFilterEditor filters={filters} onChange={onFiltersChange} />
      {showTimeControls && <HeaderTimeControls onRefresh={onRefresh} isLoading={isLoading} />}
      {children}
    </Stack>
  );
}
