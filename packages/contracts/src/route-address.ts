import { apiContracts, type ApiContract, type ApiRouteId, type DeclaredApiContract } from './routes.js';

type RouteContract<Id extends ApiRouteId> = Extract<DeclaredApiContract, { id: Id }>;
type RoutePath<Id extends ApiRouteId> = RouteContract<Id>['path'];

type SegmentParam<Segment extends string> = Segment extends `:${infer Name}` ? Name : never;
type PathParamNames<Path extends string> = Path extends `${infer Head}/${infer Tail}`
  ? SegmentParam<Head> | PathParamNames<Tail>
  : SegmentParam<Path>;

export type RouteParams<Id extends ApiRouteId> = PathParamNames<RoutePath<Id>>;
export type RouteQueryValue = string | number | undefined | readonly (string | number)[];
export type RouteQuery = Readonly<Record<string, RouteQueryValue>>;

export type RouteAddressOptions<Id extends ApiRouteId> = {
  query?: RouteQuery;
  relativeTo?: string;
} & ([RouteParams<Id>] extends [never]
  ? { params?: undefined }
  : { params: Readonly<Record<RouteParams<Id>, string | number>> });

type RouteIdWithoutParams = {
  [Id in ApiRouteId]: [RouteParams<Id>] extends [never] ? Id : never;
}[ApiRouteId];

export const portfolioRouteMount = '/api/portfolios';

const contractsById = new Map<string, ApiContract>();
for (const contract of apiContracts) {
  if (contractsById.has(contract.id)) throw new Error(`Duplicate API route id: ${contract.id}`);
  contractsById.set(contract.id, contract);
}

function routeContract(id: ApiRouteId): ApiContract {
  const contract = contractsById.get(id);
  if (!contract) throw new Error(`Unknown API route: ${id}`);
  return contract;
}

export function findContractById(id: string): ApiContract | undefined {
  return contractsById.get(id);
}

export function routePathTemplate<Id extends ApiRouteId>(id: Id): string {
  return routeContract(id).path;
}

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value));
}

function renderPath(template: string, params?: Readonly<Record<string, string | number | undefined>>): string {
  return template
    .split('/')
    .map((segment) => {
      if (!segment.startsWith(':')) return segment;
      const name = segment.slice(1);
      const value = params?.[name];
      if (value === undefined) throw new Error(`Missing route parameter: ${name}`);
      return encodeSegment(value);
    })
    .join('/');
}

function isQueryList(value: RouteQueryValue): value is readonly (string | number)[] {
  return Array.isArray(value);
}

function renderQuery(query?: RouteQuery): string {
  if (!query) return '';
  const entries: string[] = [];
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    const values: readonly (string | number)[] = isQueryList(value) ? value : [value];
    for (const item of values) entries.push(key + '=' + encodeSegment(item));
  }
  return entries.length ? '?' + entries.join('&') : '';
}

function applyMount(path: string, relativeTo?: string): string {
  if (relativeTo === undefined) return path;
  if (path === relativeTo) return '';
  if (path.startsWith(relativeTo + '/')) return path.slice(relativeTo.length);
  throw new Error(`Route ${path} is outside ${relativeTo}`);
}

type RouteAddressInput = {
  params?: Readonly<Record<string, string | number>>;
  query?: RouteQuery;
  relativeTo?: string;
};

export function routeAddress<Id extends ApiRouteId>(id: Id, options: RouteAddressOptions<Id>): string;
export function routeAddress<Id extends RouteIdWithoutParams>(id: Id): string;
export function routeAddress(id: ApiRouteId, options?: RouteAddressInput): string {
  const path = applyMount(renderPath(routePathTemplate(id), options?.params), options?.relativeTo);
  return path + renderQuery(options?.query);
}

export type RouteMatchOptions = {
  caseInsensitive?: boolean;
  relativeTo?: string;
};

export function matchRouteAddress(
  id: ApiRouteId,
  address: string,
  options: RouteMatchOptions = {},
): Readonly<Record<string, string>> | undefined {
  const template = applyMount(routePathTemplate(id), options.relativeTo).split('/');
  const actual = address.split('/');
  if (template.length !== actual.length) return undefined;
  const params: Record<string, string> = {};
  for (let index = 0; index < template.length; index++) {
    const expected = template[index] ?? '';
    const value = actual[index] ?? '';
    if (expected.startsWith(':')) {
      if (!value) return undefined;
      params[expected.slice(1)] = value;
      continue;
    }
    const matches = options.caseInsensitive ? expected.toLowerCase() === value.toLowerCase() : expected === value;
    if (!matches) return undefined;
  }
  return params;
}
