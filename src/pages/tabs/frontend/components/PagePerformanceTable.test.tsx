import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { of } from 'rxjs';
import { getBackendSrv } from '@grafana/runtime';
import { PagePerformanceTable } from './PagePerformanceTable';

jest.mock('@grafana/runtime', () => ({
  getBackendSrv: jest.fn(),
}));

jest.mock('../../../../utils/timeRange', () => ({
  useTimeRange: () => ({ from: 'now-1h', to: 'now', fromMs: 1000, toMs: 2000 }),
}));

describe('PagePerformanceTable', () => {
  beforeEach(() => {
    (getBackendSrv as jest.Mock).mockReturnValue({
      fetch: () =>
        of({
          data: {
            results: {
              A: {
                frames: [
                  {
                    schema: {
                      fields: [
                        { name: 'page' },
                        { name: 'p75_ttfb' },
                        { name: 'p75_fcp' },
                        { name: 'p75_lcp' },
                        { name: 'p75_cls' },
                        { name: 'p75_inp' },
                      ],
                    },
                    data: {
                      values: [
                        ['/accounts', '/admin/support'],
                        [11, 15],
                        [145, 242],
                        [178, 242],
                        [0.04, 0.14],
                        [18, 40],
                      ],
                    },
                  },
                ],
              },
              B: {
                frames: [
                  {
                    schema: { fields: [{ name: 'page' }, { name: 'errors' }] },
                    data: {
                      values: [
                        ['/accounts', '/admin/support'],
                        [0, 3],
                      ],
                    },
                  },
                ],
              },
              C: {
                frames: [
                  {
                    schema: { fields: [{ name: 'page' }, { name: 'ttfb' }, { name: 'lcp' }] },
                    data: {
                      values: [
                        ['/accounts', '/accounts'],
                        [10, 12],
                        [170, 185],
                      ],
                    },
                  },
                ],
              },
            },
          },
        }),
    });
  });

  it('renders route rows, filters by search, and invokes onSelectRoute on click', async () => {
    const onSelectRoute = jest.fn();
    render(<PagePerformanceTable service="storefront" clickHouseUid="ch-uid" onSelectRoute={onSelectRoute} />);

    await waitFor(() => expect(screen.getByText('/accounts')).toBeInTheDocument());
    expect(screen.getByText('/admin/support')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search routes'), { target: { value: 'admin' } });
    expect(screen.queryByText('/accounts')).not.toBeInTheDocument();
    expect(screen.getByText('/admin/support')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('page-perf-row-/admin/support'));
    expect(onSelectRoute).toHaveBeenCalledWith(expect.objectContaining({ pageId: '/admin/support', errors: 3 }));
  });
});
