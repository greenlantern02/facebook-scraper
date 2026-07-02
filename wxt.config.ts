import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'FB Apartments Map',
    description: 'Map viewer for apartment listings posted in a Facebook group',
    permissions: ['storage', 'scripting', 'tabs'],
    host_permissions: [
      'https://*.facebook.com/*',
      'https://nominatim.openstreetmap.org/*',
      'https://maps.googleapis.com/*',
    ],
  },
});
