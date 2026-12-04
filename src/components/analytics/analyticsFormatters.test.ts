import { formatEventTimestamp, parsePropsEntries, parseStringArray, truncateId } from './analyticsFormatters';

describe('analyticsFormatters', () => {
  it('formats epoch millisecond timestamps with ISO tooltip', () => {
    const res = formatEventTimestamp(1796311026974);
    expect(res.title).toBe(new Date(1796311026974).toISOString());
    expect(res.label).not.toBe('1796311026974');
  });

  it('truncates long UUIDs while preserving full value', () => {
    const res = truncateId('07eac4dc-3862-4056-9c17-632a527c7f7f');
    expect(res.short).toBe('07eac4dc…7f7f');
    expect(res.full).toBe('07eac4dc-3862-4056-9c17-632a527c7f7f');
  });

  it('parses string arrays and JSON-encoded arrays', () => {
    expect(parseStringArray(['/a', '/b'])).toEqual(['/a', '/b']);
    expect(parseStringArray('["/a","/b"]')).toEqual(['/a', '/b']);
  });

  it('parses props objects and JSON-encoded props', () => {
    expect(parsePropsEntries({ path: '/login', title: 'Sanad' })).toEqual([
      ['path', '/login'],
      ['title', 'Sanad'],
    ]);
    expect(parsePropsEntries('{"path":"/login"}')).toEqual([['path', '/login']]);
  });
});
