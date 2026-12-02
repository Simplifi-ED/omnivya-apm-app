import React from 'react';
import { useStyles2 } from '@grafana/ui';
import { GrafanaTheme2 } from '@grafana/data';
import { css } from '@emotion/css';

export interface AnalyticsTableColumn {
  id: string;
  label: string;
  render?: (row: unknown[]) => React.ReactNode;
}

export interface AnalyticsTableProps {
  columns: AnalyticsTableColumn[];
  rows: unknown[][];
  keyField: (row: unknown[], index: number) => string;
}

export function AnalyticsTable({ columns, rows, keyField }: AnalyticsTableProps) {
  const styles = useStyles2(getStyles);

  return (
    <div className={styles.wrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            {columns.map((col) => (
              <th key={col.id}>{col.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => (
            <tr key={keyField(row, idx)}>
              {columns.map((col, cIdx) => (
                <td key={col.id}>{col.render ? col.render(row) : String(row[cIdx] ?? '')}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  wrap: css`
    overflow-x: auto;
  `,
  table: css`
    width: 100%;
    border-collapse: collapse;
    th,
    td {
      padding: ${theme.spacing(1)};
      border-bottom: 1px solid ${theme.colors.border.weak};
      text-align: left;
      font-size: ${theme.typography.bodySmall.fontSize};
    }
    th {
      color: ${theme.colors.text.secondary};
      font-weight: ${theme.typography.fontWeightMedium};
      border-bottom: 1px solid ${theme.colors.border.medium};
    }
    tbody tr:hover {
      background: ${theme.colors.action.hover};
    }
  `,
});
