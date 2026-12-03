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
          Table <code>{analyticsCap.table || 'default.events'}</code> was not found in ClickHouse (
          {analyticsCap.error || 'configure the OTel events pipeline or update the table name in plugin settings'}).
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
