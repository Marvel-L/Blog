import { PlannerSyncError, parsePlannerResponse, type PlannerTransport } from './sync';

export const apiOrigin = () => {
  const configured = import.meta.env.VITE_PLANNER_API_ORIGIN as string | undefined;
  const origin =
    configured || (import.meta.env.VITE_DEPLOY_TARGET === 'cloud' ? window.location.origin : 'https://43.138.216.53');
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    url.username ||
    url.password ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
  )
    throw new Error('计划云端地址配置无效');
  return origin;
};
export const authorizationStorage = {
  getItem: (key: string) => sessionStorage.getItem(key),
  setItem: (key: string, value: string) => sessionStorage.setItem(key, value),
  removeItem: (key: string) => sessionStorage.removeItem(key),
};
export const plannerRead = async (origin: string, token: string, path: string, signal: AbortSignal) => {
  const response = await fetch(`${origin}/api/v1/planner${path}`, {
    credentials: token ? 'omit' : 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) throw new Error(response.status === 404 ? '该历史版本已不存在' : '无法读取月计划历史，请重试');
  return response.json();
};
export const plannerTransport = <S>(
  origin: string,
  token: string,
  path: string,
  parse: (raw: string) => S,
): PlannerTransport<S> => {
  const request = async (signal: AbortSignal, mutation?: Parameters<PlannerTransport<S>['save']>[0]) => {
    const restoring = path === '/dashboard' && mutation?.restoreFor;
    const response = await fetch(`${origin}/api/v1/planner${restoring ? '/restore' : path}`, {
      method: mutation ? 'PUT' : 'GET',
      credentials: token ? 'omit' : 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(mutation ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(mutation
        ? {
            body: JSON.stringify(
              restoring
                ? {
                    baseRevision: mutation.baseRevision,
                    mutationId: mutation.mutationId,
                    state: mutation.state,
                    expectedUserId: mutation.restoreFor,
                  }
                : mutation,
            ),
          }
        : {}),
    });
    if (response.status === 409) throw new PlannerSyncError(409, parsePlannerResponse(await response.json(), parse));
    if (!response.ok) throw new PlannerSyncError(response.status);
    return parsePlannerResponse(await response.json(), parse);
  };
  return { load: (signal) => request(signal), save: (mutation, signal) => request(signal, mutation) };
};
