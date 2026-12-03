import React, { useState } from 'react';
import { Button, Combobox, IconButton, Input, Stack, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2 } from '@grafana/data';
import { css } from '@emotion/css';
import { PropFilter } from '../../api/productAnalytics';
import { PropPicker } from './PropPicker';

const OP_OPTIONS: Array<{ label: string; value: PropFilter['op'] }> = [
  { label: '=', value: '=' },
  { label: '!=', value: '!=' },
  { label: 'contains', value: 'contains' },
  { label: 'not contains', value: 'not_contains' },
];

export interface PropFilterEditorProps {
  filters: PropFilter[];
  onChange: (next: PropFilter[]) => void;
  eventName?: string;
}

/** Inline pill editor for PropFilter[] criteria. */
export function PropFilterEditor({ filters, onChange, eventName }: PropFilterEditorProps) {
  const styles = useStyles2(getStyles);
  const [adding, setAdding] = useState(false);
  const [draftKey, setDraftKey] = useState('');
  const [draftOp, setDraftOp] = useState<PropFilter['op']>('=');
  const [draftVal, setDraftVal] = useState('');

  const remove = (idx: number) => {
    onChange(filters.filter((_, i) => i !== idx));
  };

  const commit = (e: React.FormEvent) => {
    e.preventDefault();
    const key = draftKey.trim();
    const value = draftVal.trim();
    if (!key || !value) {
      return;
    }
    onChange([...filters, { key, op: draftOp, value }]);
    setDraftKey('');
    setDraftVal('');
    setAdding(false);
  };

  return (
    <Stack direction="row" gap={1} alignItems="center" wrap="wrap">
      {filters.map((f, idx) => (
        <span key={`${f.key}-${f.op}-${f.value}-${idx}`} className={styles.pill}>
          <span className={styles.pillKey}>{f.key}</span>
          <span className={styles.pillOp}>
            {f.op} {f.value}
          </span>
          <IconButton name="times" size="sm" tooltip="Remove filter" onClick={() => remove(idx)} />
        </span>
      ))}
      {!adding ? (
        <Button variant="secondary" size="sm" icon="plus" onClick={() => setAdding(true)}>
          Filter
        </Button>
      ) : (
        <form onSubmit={commit} className={styles.draftForm}>
          <PropPicker
            eventName={eventName}
            value={draftKey}
            onChange={setDraftKey}
            placeholder="Property..."
            width={20}
          />
          <Combobox
            options={OP_OPTIONS}
            value={draftOp}
            onChange={(v) => setDraftOp((v?.value as PropFilter['op']) ?? '=')}
            width={14}
          />
          <Input
            width={16}
            value={draftVal}
            placeholder="Value..."
            onChange={(e) => setDraftVal(e.currentTarget.value)}
          />
          <Button type="submit" size="sm" variant="primary" disabled={!draftKey || !draftVal.trim()}>
            Apply
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => setAdding(false)}>
            Cancel
          </Button>
        </form>
      )}
    </Stack>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  pill: css`
    display: inline-flex;
    align-items: center;
    gap: ${theme.spacing(0.75)};
    padding: ${theme.spacing(0.25, 0.75)};
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    font-size: ${theme.typography.bodySmall.fontSize};
    font-family: ${theme.typography.fontFamilyMonospace};
  `,
  pillKey: css`
    color: ${theme.colors.text.secondary};
  `,
  pillOp: css`
    color: ${theme.colors.text.primary};
  `,
  draftForm: css`
    display: inline-flex;
    align-items: center;
    gap: ${theme.spacing(0.75)};
    flex-wrap: wrap;
  `,
});
