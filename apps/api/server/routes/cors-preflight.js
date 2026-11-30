// server/api/cors-preflight.js
import { defineHandler } from 'nitro/h3'

export default defineHandler((event) => {
    // Get origin from request or use wildcard
    const origin = (event.req.headers.get('origin') ?? undefined) || '*';
    // Set CORS headers
    event.res.headers.set('Access-Control-Allow-Origin', origin);
    event.res.headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    event.res.headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
    event.res.headers.set('Access-Control-Allow-Credentials', 'true');
    event.res.headers.set('Access-Control-Max-Age', '86400');

    // Return 204 No Content
    event.res.status = 204;
    return '';
  });
