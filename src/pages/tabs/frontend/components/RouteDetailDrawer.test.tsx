import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RouteDetailDrawer } from './RouteDetailDrawer';

jest.mock('./IssuesTable', () => ({
  IssuesTable: () => <div data-testid="route-issues-table" />,
}));

describe('RouteDetailDrawer', () => {
  it('renders route vitals and calls onClose', () => {
    const onClose = jest.fn();
    render(
      <MemoryRouter>
        <RouteDetailDrawer
          pageId="/admin/support"
          namespace="team-a"
          service="storefront"
          row={{
            pageId: '/admin/support',
            ttfb: 15,
            fcp: 242,
            lcp: 242,
            cls: 0.14,
            inp: 40,
            errors: 0,
            series: { ttfb: [], fcp: [], lcp: [], cls: [], inp: [] },
          }}
          onClose={onClose}
        />
      </MemoryRouter>
    );

    expect(screen.getByText('Route: /admin/support')).toBeInTheDocument();
    expect(screen.getByTestId('route-issues-table')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(onClose).toHaveBeenCalled();
  });
});
