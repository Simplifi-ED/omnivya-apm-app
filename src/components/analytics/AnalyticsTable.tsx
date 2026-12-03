import React, { useMemo } from 'react';
import { InteractiveTable, type Column } from '@grafana/ui';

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

interface IndexedRow {
  __key: string;
  __row: unknown[];
  [colId: string]: unknown;
}

export function AnalyticsTable({ columns, rows, keyField }: AnalyticsTableProps) {
  const data = useMemo<IndexedRow[]>(
    () =>
      rows.map((row, idx) => {
        const record: IndexedRow = { __key: keyField(row, idx), __row: row };
        columns.forEach((col, cIdx) => {
          record[col.id] = row[cIdx];
        });
        return record;
      }),
    [columns, rows, keyField]
  );

  const tableColumns = useMemo<Array<Column<IndexedRow>>>(
    () =>
      columns.map((col, cIdx) => ({
        id: col.id,
        header: col.label,
        sortType: 'alphanumeric',
        cell: ({ row }) => {
          const raw = row.original.__row;
          return col.render ? col.render(raw) : String(raw[cIdx] ?? '');
        },
      })),
    [columns]
  );

  return <InteractiveTable columns={tableColumns} data={data} getRowId={(r) => r.__key} pageSize={25} />;
}
