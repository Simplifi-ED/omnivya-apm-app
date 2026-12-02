import React, { useState } from 'react';
import { Button, ClipboardButton, LinkButton, Modal } from '@grafana/ui';
import { usePluginDatasources } from '../../utils/datasources';
import { buildClickHouseExploreUrl } from '../../utils/explore';
import { useTimeRange } from '../../utils/timeRange';

export interface SqlPreviewButtonProps {
  sql?: string;
}

export function SqlPreviewButton({ sql }: SqlPreviewButtonProps) {
  const [open, setOpen] = useState(false);
  const { from, to } = useTimeRange();
  const { clickHouseUid: chUid } = usePluginDatasources();

  if (!sql) {
    return null;
  }

  const exploreHref = chUid ? buildClickHouseExploreUrl(chUid, sql, { from, to }) : undefined;

  return (
    <>
      <Button variant="secondary" size="sm" icon="code-branch" onClick={() => setOpen(true)}>
        View SQL
      </Button>
      <Modal title="Generated ClickHouse SQL" isOpen={open} onDismiss={() => setOpen(false)}>
        <pre
          style={{
            padding: 12,
            borderRadius: 4,
            overflowX: 'auto',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            fontSize: 12,
          }}
        >
          {sql}
        </pre>
        <Modal.ButtonRow>
          <ClipboardButton getText={() => sql} variant="secondary" icon="copy">
            Copy SQL
          </ClipboardButton>
          {exploreHref && (
            <LinkButton href={exploreHref} target="_blank" rel="noreferrer" variant="primary" icon="compass">
              Open in Explore
            </LinkButton>
          )}
          <Button variant="secondary" onClick={() => setOpen(false)}>
            Close
          </Button>
        </Modal.ButtonRow>
      </Modal>
    </>
  );
}
