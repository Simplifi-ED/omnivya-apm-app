import React, { useMemo } from 'react';
import { Badge, Combobox } from '@grafana/ui';
import { REGISTERED_EVENTS, REGISTERED_EVENT_SET } from '../../utils/eventsRegistry';

export interface EventPickerProps {
  value: string;
  onChange: (event: string) => void;
  extraEvents?: string[];
  placeholder?: string;
  width?: number;
  allowClear?: boolean;
}

export function EventPicker({
  value,
  onChange,
  extraEvents = [],
  placeholder = 'Select event...',
  width = 28,
  allowClear = false,
}: EventPickerProps) {
  const options = useMemo(() => {
    const names = new Set<string>([...REGISTERED_EVENTS, ...extraEvents]);
    return [...names].sort().map((name) => ({
      label: name,
      value: name,
      description: REGISTERED_EVENT_SET.has(name) ? 'registered' : 'unregistered',
    }));
  }, [extraEvents]);

  const isUnregistered = Boolean(value) && !REGISTERED_EVENT_SET.has(value);

  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <Combobox
        options={options}
        value={value || null}
        onChange={(opt: { value?: string } | null) => onChange(opt?.value ?? '')}
        placeholder={placeholder}
        width={width}
        isClearable={allowClear}
      />
      {isUnregistered && <Badge text="Unregistered" color="orange" />}
    </div>
  );
}
