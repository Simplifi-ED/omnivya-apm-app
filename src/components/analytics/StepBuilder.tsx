import React from 'react';
import { Button, IconButton, Stack, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2 } from '@grafana/data';
import { css } from '@emotion/css';
import { FunnelStep } from '../../api/productAnalytics';
import { EventPicker } from './EventPicker';

export interface StepBuilderProps {
  steps: FunnelStep[];
  onChange: (steps: FunnelStep[]) => void;
  maxSteps?: number;
  minSteps?: number;
  layout?: 'horizontal' | 'vertical';
}

export function StepBuilder({ steps, onChange, maxSteps = 6, minSteps = 2, layout = 'vertical' }: StepBuilderProps) {
  const styles = useStyles2(getStyles);

  const updateStep = (idx: number, event: string) => {
    onChange(steps.map((s, i) => (i === idx ? { ...s, event } : s)));
  };

  const removeStep = (idx: number) => {
    if (steps.length <= minSteps) {
      return;
    }
    onChange(steps.filter((_, i) => i !== idx));
  };

  const moveStep = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= steps.length) {
      return;
    }
    const next = [...steps];
    [next[idx], next[target]] = [next[target], next[idx]];
    onChange(next);
  };

  const addStep = () => {
    if (steps.length >= maxSteps) {
      return;
    }
    onChange([...steps, { event: 'feature_used' }]);
  };

  return (
    <Stack
      direction={layout === 'vertical' ? 'column' : 'row'}
      gap={1}
      alignItems={layout === 'vertical' ? 'stretch' : 'center'}
      wrap={layout === 'horizontal' ? 'wrap' : undefined}
    >
      {steps.map((step, idx) => (
        <div key={idx} className={layout === 'vertical' ? styles.stepCard : styles.stepChip}>
          <span className={styles.stepNum}>{idx + 1}.</span>
          <div className={styles.pickerWrap}>
            <EventPicker value={step.event} onChange={(ev) => updateStep(idx, ev)} width={22} />
          </div>
          {layout === 'vertical' && (
            <div className={styles.stepActions}>
              <IconButton
                name="arrow-up"
                size="sm"
                tooltip="Move step up"
                disabled={idx === 0}
                onClick={() => moveStep(idx, -1)}
              />
              <IconButton
                name="arrow-down"
                size="sm"
                tooltip="Move step down"
                disabled={idx === steps.length - 1}
                onClick={() => moveStep(idx, 1)}
              />
            </div>
          )}
          {steps.length > minSteps && (
            <IconButton name="times" size="sm" tooltip="Remove step" onClick={() => removeStep(idx)} />
          )}
        </div>
      ))}
      {steps.length < maxSteps && (
        <Button variant="secondary" size="sm" icon="plus" onClick={addStep}>
          Add step
        </Button>
      )}
    </Stack>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  stepChip: css`
    display: inline-flex;
    align-items: center;
    gap: ${theme.spacing(0.75)};
  `,
  stepCard: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(0.75)};
    padding: ${theme.spacing(0.75, 1)};
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
  `,
  pickerWrap: css`
    flex: 1;
    min-width: 0;
  `,
  stepActions: css`
    display: inline-flex;
    align-items: center;
  `,
  stepNum: css`
    font-size: ${theme.typography.bodySmall.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
    font-variant-numeric: tabular-nums;
    color: ${theme.colors.text.secondary};
    min-width: 18px;
  `,
});
