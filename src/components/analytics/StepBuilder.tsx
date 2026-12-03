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
}

export function StepBuilder({ steps, onChange, maxSteps = 6, minSteps = 2 }: StepBuilderProps) {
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

  const addStep = () => {
    if (steps.length >= maxSteps) {
      return;
    }
    onChange([...steps, { event: 'feature_used' }]);
  };

  return (
    <Stack direction="row" gap={1} alignItems="center" wrap="wrap">
      {steps.map((step, idx) => (
        <div key={idx} className={styles.stepChip}>
          <span className={styles.stepNum}>{idx + 1}.</span>
          <EventPicker value={step.event} onChange={(ev) => updateStep(idx, ev)} width={22} />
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
  stepNum: css`
    font-size: ${theme.typography.bodySmall.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
    font-variant-numeric: tabular-nums;
    color: ${theme.colors.text.secondary};
  `,
});
