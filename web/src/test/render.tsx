import { QueryClient } from '@tanstack/react-query';
import { render, type RenderResult } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { Providers } from '../app/App';
import { routes } from '../app/routes';
import { setTransport, type FetchLike } from '../lib/api';

export function testClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
}

/** Render the whole app at `path`. By default the API is the in-browser mock. */
export function renderRoute(path: string, transport: FetchLike | null = null): RenderResult & { router: ReturnType<typeof createMemoryRouter> } {
  setTransport(transport);
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const result = render(
    <Providers client={testClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  return { ...result, router };
}

/** A transport where every request fails with the given API error. */
export function failingTransport(status = 500, code = 'internal', message = 'boom'): FetchLike {
  return async (input) => {
    if (input.endsWith('/bootstrap')) {
      return new Response(JSON.stringify({ data: { token: 't', version: 'test' }, error: null, meta: {} }), { status: 200 });
    }
    return new Response(JSON.stringify({ data: null, error: { code, message }, meta: {} }), { status });
  };
}
