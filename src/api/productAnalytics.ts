import { getBackendSrv } from '@grafana/runtime';
import { lastValueFrom } from 'rxjs';
import pluginJson from '../plugin.json';

const BASE_URL = `/api/plugins/${pluginJson.id}/resources/analytics`;

export type AnalyticsPlatform = '' | 'web' | 'server';

export interface PropFilter {
  key: string;
  op: '=' | '!=' | 'contains' | 'not_contains';
  value: string;
}

export interface AnalyticsResponseMeta {
  query_ms: number;
  rows_scanned: number;
  sql?: string;
}

export interface AnalyticsTabularResponse {
  columns: string[];
  rows: unknown[][];
  meta: AnalyticsResponseMeta;
  unavailable?: boolean;
  error?: string;
}

export interface TrendSeriesSpec {
  event: string;
  math: 'total' | 'unique_users' | 'per_user';
}

export interface TrendsRequest {
  series: TrendSeriesSpec[];
  interval: 'hour' | 'day' | 'week' | 'month';
  breakdown?: string;
  environment?: string;
  platform?: AnalyticsPlatform;
  filters?: PropFilter[];
  comparePrevious?: boolean;
}

export interface FunnelStep {
  event: string;
  filters?: PropFilter[];
}

export interface FunnelRequest {
  steps: FunnelStep[];
  windowSeconds: number;
  breakdown?: string;
  firstOccurrenceOnly: boolean;
  environment?: string;
  platform?: AnalyticsPlatform;
  filters?: PropFilter[];
}

export interface RetentionRequest {
  startEvent: string;
  returnEvent: string;
  period: 'day' | 'week';
  cohortSize: number;
  environment?: string;
  platform?: AnalyticsPlatform;
  filters?: PropFilter[];
}

export interface PathsRequest {
  startEvent?: string;
  depth: number;
  minUsers: number;
  excludedEvents?: string[];
  environment?: string;
  platform?: AnalyticsPlatform;
  filters?: PropFilter[];
}

function timeParams(fromMs: number, toMs: number): Record<string, string> {
  return {
    from: String(Math.floor(fromMs / 1000)),
    to: String(Math.floor(toMs / 1000)),
  };
}

async function getAnalytics<T>(path: string, params?: Record<string, string>): Promise<T> {
  const query = params ? new URLSearchParams(params).toString() : '';
  const qs = query ? `?${query}` : '';
  const response = await lastValueFrom(getBackendSrv().fetch<T>({ url: `${BASE_URL}${path}${qs}`, method: 'GET' }));
  return response.data;
}

async function postAnalytics<T>(path: string, fromMs: number, toMs: number, body: unknown): Promise<T> {
  const qs = new URLSearchParams(timeParams(fromMs, toMs)).toString();
  const response = await lastValueFrom(
    getBackendSrv().fetch<T>({
      url: `${BASE_URL}${path}?${qs}`,
      method: 'POST',
      data: body,
    })
  );
  return response.data;
}

export function queryTrends(fromMs: number, toMs: number, req: TrendsRequest): Promise<AnalyticsTabularResponse> {
  return postAnalytics<AnalyticsTabularResponse>('/trends', fromMs, toMs, req);
}

export function queryFunnel(fromMs: number, toMs: number, req: FunnelRequest): Promise<AnalyticsTabularResponse> {
  return postAnalytics<AnalyticsTabularResponse>('/funnel', fromMs, toMs, req);
}

export function queryRetention(fromMs: number, toMs: number, req: RetentionRequest): Promise<AnalyticsTabularResponse> {
  return postAnalytics<AnalyticsTabularResponse>('/retention', fromMs, toMs, req);
}

export function queryPaths(fromMs: number, toMs: number, req: PathsRequest): Promise<AnalyticsTabularResponse> {
  return postAnalytics<AnalyticsTabularResponse>('/paths', fromMs, toMs, req);
}

export function listAnalyticsEvents(
  environment?: string,
  platform?: AnalyticsPlatform
): Promise<AnalyticsTabularResponse> {
  const params: Record<string, string> = {};
  if (environment) {
    params.environment = environment;
  }
  if (platform) {
    params.platform = platform;
  }
  return getAnalytics<AnalyticsTabularResponse>('/events', params);
}

export function getAnalyticsEventSample(
  name: string,
  fromMs: number,
  toMs: number,
  environment?: string,
  platform?: AnalyticsPlatform
): Promise<AnalyticsTabularResponse> {
  return getAnalytics<AnalyticsTabularResponse>(`/events/${encodeURIComponent(name)}/sample`, {
    ...timeParams(fromMs, toMs),
    ...(environment ? { environment } : {}),
    ...(platform ? { platform } : {}),
  });
}

export function getAnalyticsEventProps(name: string, fromMs: number, toMs: number): Promise<AnalyticsTabularResponse> {
  return getAnalytics<AnalyticsTabularResponse>(`/events/${encodeURIComponent(name)}/props`, timeParams(fromMs, toMs));
}

export function searchPersons(
  q: string,
  fromMs: number,
  toMs: number,
  event?: string
): Promise<AnalyticsTabularResponse> {
  return getAnalytics<AnalyticsTabularResponse>('/persons', {
    ...timeParams(fromMs, toMs),
    ...(q ? { q } : {}),
    ...(event ? { event } : {}),
  });
}

export function getPersonDetail(id: string, fromMs: number, toMs: number): Promise<AnalyticsTabularResponse> {
  return getAnalytics<AnalyticsTabularResponse>(`/persons/${encodeURIComponent(id)}`, timeParams(fromMs, toMs));
}
