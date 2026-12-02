import React from 'react';
import { Button, IconButton, useStyles2 } from '@grafana/ui';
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
    const next = steps.map((s, i) => (i === idx ? { ...s, event } : s));
    onChange(next);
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
    <div className={styles.container}>
      {steps.map((step, idx) => (
        <div key={idx} className={styles.row}>
          <span className={styles.stepNum}>Step {idx + 1}</span>
          <EventPicker value={step.event} onChange={(ev) => updateStep(idx, ev)} width={26} />
          {steps.length > minSteps && (
            <IconButton name="trash-alt" tooltip="Remove step" onClick={() => removeStep(idx)} />
          )}
        </div>
      ))}
      {steps.length < maxSteps && (
        <div>
          <Button variant="secondary" size="sm" icon="plus" onClick={addStep}>
            Add step
          </Button>
        </div>
      )}
    </div>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  container: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1)};
  `,
  row: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
  `,
  stepNum: css`
    min-width: 52px;
    font-weight: ${theme.typography.fontWeightMedium};
    color: ${theme.colors.text.secondary};
  `,
});
