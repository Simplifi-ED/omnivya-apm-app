import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { Combobox, Icon, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2 } from '@grafana/data';
import { css } from '@emotion/css';
import { useUrlParams } from '../../../../utils/useUrlState';

interface FrontendFilterBarProps {
  environments?: string[];
}

export function FrontendFilterBar({ environments = [] }: FrontendFilterBarProps) {
  const styles = useStyles2(getStyles);
  const [searchParams] = useSearchParams();
  const updateParams = useUrlParams();

  if (environments.length === 0) {
    return null;
  }

  const envValue = searchParams.get('environment') ?? '';
  const envOptions = [
    { label: 'All environments', value: '' },
    ...environments.map((env) => ({ label: env, value: env })),
  ];

  return (
    <div className={styles.bar}>
      <span className={styles.label}>
        <Icon name="filter" size="sm" /> Filters
      </span>
      <Combobox
        options={envOptions}
        value={envValue}
        onChange={(opt) => updateParams({ environment: opt?.value || null }, { replace: true })}
        width={22}
        placeholder="Environment"
        aria-label="Environment filter"
      />
    </div>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  bar: css`
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: ${theme.spacing(1)};
  `,
  label: css`
    display: inline-flex;
    align-items: center;
    gap: ${theme.spacing(0.5)};
    font-size: ${theme.typography.sm.fontSize};
    color: ${theme.colors.text.secondary};
    font-weight: ${theme.typography.fontWeightMedium};
    margin-right: ${theme.spacing(0.5)};
  `,
});
