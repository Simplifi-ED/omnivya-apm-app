import React, { useMemo } from 'react';
import { Combobox } from '@grafana/ui';
import { EVENT_PROPS_BY_NAME, PII_DENYLIST_PROPS } from '../../utils/eventsRegistry';

export interface PropPickerProps {
  eventName?: string;
  value: string;
  onChange: (prop: string) => void;
  placeholder?: string;
  width?: number;
}

export function PropPicker({
  eventName,
  value,
  onChange,
  placeholder = 'Breakdown property...',
  width = 24,
}: PropPickerProps) {
  const options = useMemo(() => {
    const keys = new Set<string>();
    if (eventName && EVENT_PROPS_BY_NAME[eventName]) {
      EVENT_PROPS_BY_NAME[eventName].forEach((k) => keys.add(k));
    } else {
      Object.values(EVENT_PROPS_BY_NAME).forEach((list) => list.forEach((k) => keys.add(k)));
    }
    return [...keys]
      .filter((k) => !PII_DENYLIST_PROPS.has(k))
      .sort()
      .map((k) => ({ label: k, value: k }));
  }, [eventName]);

  return (
    <Combobox
      options={options}
      value={value || null}
      onChange={(opt) => onChange(opt?.value ?? '')}
      placeholder={placeholder}
      width={width}
      isClearable
    />
  );
}
