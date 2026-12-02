import React from 'react';
import { Alert, LinkButton } from '@grafana/ui';
import { AnalyticsCapability } from '../../utils/capabilities';

export interface AnalyticsEmptyStateProps {
  analyticsCap?: AnalyticsCapability;
  message?: string;
}

export function AnalyticsEmptyState({ analyticsCap, message }: AnalyticsEmptyStateProps) {
  if (analyticsCap && !analyticsCap.available) {
    return (
      <Alert severity="info" title="Product analytics events table not detected">
        <div>
          {analyticsCap.error || 'Configure a ClickHouse datasource and events table to enable product analytics.'}
        </div>
        <div style={{ marginTop: 8 }}>
          <LinkButton href="/plugins/omnivya-apm-app" variant="secondary" size="sm">
            Open Plugin Configuration
          </LinkButton>
        </div>
      </Alert>
    );
  }

  return (
    <Alert severity="info" title="No events in range">
      {message || 'No events in range. Check collector pipeline.'}
    </Alert>
  );
}
