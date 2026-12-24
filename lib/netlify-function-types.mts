import type { NetlifyJsonResponse } from './http.mts';

type NetlifyFunctionHeaders = Readonly<Record<string, string | undefined>>;
type NetlifyQueryStringParameters = Readonly<Record<string, string | undefined>>;

type NetlifyFunctionEvent = {
  httpMethod?: string;
  headers?: NetlifyFunctionHeaders | null;
  queryStringParameters?: NetlifyQueryStringParameters | null;
  rawQuery?: string;
  rawUrl?: string;
  multiValueQueryStringParameters?: Readonly<Record<string, readonly string[] | undefined>> | null;
  body?: string | null;
  isBase64Encoded?: boolean;
};

type NetlifyFunctionHandler = (
  event: NetlifyFunctionEvent,
) => Promise<NetlifyJsonResponse>;

export type {
  NetlifyFunctionEvent,
  NetlifyFunctionHandler,
  NetlifyFunctionHeaders,
  NetlifyQueryStringParameters,
};
