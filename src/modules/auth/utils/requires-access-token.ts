import { API_PREFIX, HEALTH_ROUTE } from '../../../common/constants/app.constants';

const API_ROUTE_START = `/${API_PREFIX}/`;
// The admin calls health to detect an installed service before it has paired.
const PUBLIC_API_ROUTES = [`${API_ROUTE_START}${HEALTH_ROUTE}`];

/** Whether a route (Fastify or OpenAPI path) needs the access token; pages outside the API prefix, such as /pair and /docs, do not. */
export function requiresAccessToken(route: string | undefined): boolean {
  return (
    route !== undefined && route.startsWith(API_ROUTE_START) && !PUBLIC_API_ROUTES.includes(route)
  );
}
