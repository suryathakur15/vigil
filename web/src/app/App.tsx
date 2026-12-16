import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { useState, type ReactNode } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { TooltipProvider } from '../ui/overlays';
import { InspectorProvider } from './inspector';
import { PrefsProvider, usePrefs } from './prefs';
import { routes } from './routes';
import { StreamProvider } from './stream';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        // Retrying a 4xx never helps; retry transient failures twice.
        retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
      },
    },
  });
}

function Motion({ children }: { children: ReactNode }) {
  const { prefs } = usePrefs();
  return <MotionConfig reducedMotion={prefs.reduceMotion ? 'always' : 'user'}>{children}</MotionConfig>;
}

/** Providers shared by the app and by screen tests. */
export function Providers({ children, client }: { children: ReactNode; client: QueryClient }) {
  return (
    <QueryClientProvider client={client}>
      <PrefsProvider>
        <Motion>
          <TooltipProvider delayDuration={350} skipDelayDuration={200}>
            <StreamProvider>
              <InspectorProvider>{children}</InspectorProvider>
            </StreamProvider>
          </TooltipProvider>
        </Motion>
      </PrefsProvider>
    </QueryClientProvider>
  );
}

export function App() {
  const [client] = useState(createQueryClient);
  const [router] = useState(() => createBrowserRouter(routes));
  return (
    <Providers client={client}>
      <RouterProvider router={router} />
    </Providers>
  );
}
