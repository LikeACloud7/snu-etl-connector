import { getApp } from '../src/http.js';

export const config = { maxDuration: 60 };

export default {
  fetch(request: Request): Promise<Response> {
    return getApp().mcp(request);
  },
};
