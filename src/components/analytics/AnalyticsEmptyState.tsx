import React from 'react';
import { Alert, LinkButton } from '@grafana/ui';
import { AnalyticsCapability } from '../../utils/capabilities';

export interface AnalyticsEmptyStateProps {
  analyticsCap?: AnalyticsCapability;
  message?: string;
}

export function AnalyticsEmptyState({ analyticsCap, message }: AnalyticsEmptyStateProps) {
  if (analyticsCap && !analyticsCap.available) {
    const targetTable = analyticsCap.table || 'default.events';
    return (
      <Alert severity="info" title="Events table not found">
        <div>
          No table at <code>{targetTable}</code> in ClickHouse. Configure the table name in plugin settings or start
          sending OTel events.
        </div>
        <div style={{ marginTop: 8 }}>
          <LinkButton href="/plugins/omnivya-apm-app" variant="secondary" size="sm">
            Plugin configuration
          </LinkButton>
        </div>
      </Alert>
    );
  }

  if (message) {
    return (
      <Alert severity="error" title="Failed to load analytics">
        {message}
      </Alert>
    );
  }

  return (
    <Alert severity="info" title="No events in range">
      No events found for the selected time range and filters.
    </Alert>
  );
}
