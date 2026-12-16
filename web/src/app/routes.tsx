import { lazy } from 'react';
import { useRouteError, type RouteObject } from 'react-router-dom';
import { EmptyState } from '../ui/feedback';
import { RouteError, Shell } from './Shell';

const Pulse = lazy(() => import('../pulse/Pulse'));
const Sessions = lazy(() => import('../sessions/Sessions'));
const SessionDetail = lazy(() => import('../session-detail/SessionDetail'));
const Search = lazy(() => import('../search/Search'));
const Analytics = lazy(() => import('../analytics/Analytics'));
const Projects = lazy(() => import('../projects/Projects'));
const Facts = lazy(() => import('../facts/Facts'));
const Vault = lazy(() => import('../vault/Vault'));
const Settings = lazy(() => import('../settings/Settings'));
const Gallery = lazy(() => import('../gallery/Gallery'));

function Boundary() {
  return <RouteError error={useRouteError()} />;
}

function NotFound() {
  return <EmptyState title="There is nothing at this address">Use the navigation or press ⌘K to find what you need.</EmptyState>;
}

export const routes: RouteObject[] = [
  {
    path: '/',
    element: <Shell />,
    errorElement: <Boundary />,
    children: [
      { index: true, element: <Pulse /> },
      { path: 'sessions', element: <Sessions /> },
      { path: 'sessions/:id', element: <SessionDetail /> },
      { path: 'search', element: <Search /> },
      { path: 'analytics', element: <Analytics /> },
      { path: 'projects', element: <Projects /> },
      { path: 'facts', element: <Facts /> },
      { path: 'vault', element: <Vault /> },
      { path: 'settings', element: <Settings /> },
      { path: 'gallery', element: <Gallery /> },
      { path: '*', element: <NotFound /> },
    ].map((r) => ({ ...r, errorElement: <Boundary /> })),
  },
];
