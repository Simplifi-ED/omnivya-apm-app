import React from 'react';
import { render, screen } from '@testing-library/react';
import { FrontendKpiStrip } from './FrontendKpiStrip';

describe('FrontendKpiStrip', () => {
  it('renders Page Loads, JS errors, Sessions, and all five CWV bullet graphs', () => {
    render(
      <FrontendKpiStrip
        pageLoads={432}
        jsErrors={2}
        sessions={118}
        vitals={{ ttfb: 26, fcp: 180, lcp: 180, cls: 0.01, inp: 40 }}
      />
    );

    expect(screen.getByTestId('kpi-stat-page-loads')).toHaveTextContent('432');
    expect(screen.getByTestId('kpi-stat-js-errors')).toHaveTextContent('2');
    expect(screen.getByTestId('kpi-stat-sessions')).toHaveTextContent('118');
    expect(screen.getByTestId('bullet-graph-TTFB')).toBeInTheDocument();
    expect(screen.getByTestId('bullet-graph-FCP')).toBeInTheDocument();
    expect(screen.getByTestId('bullet-graph-LCP')).toBeInTheDocument();
    expect(screen.getByTestId('bullet-graph-CLS')).toBeInTheDocument();
    expect(screen.getByTestId('bullet-graph-INP')).toBeInTheDocument();
  });

  it('renders dash fallback when counts or vitals are missing', () => {
    render(<FrontendKpiStrip />);

    expect(screen.getByTestId('kpi-stat-page-loads')).toHaveTextContent('-');
    expect(screen.getByTestId('kpi-stat-js-errors')).toHaveTextContent('-');
    expect(screen.getByTestId('kpi-stat-sessions')).toHaveTextContent('-');
  });
});
