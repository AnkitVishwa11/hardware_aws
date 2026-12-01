import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';

/**
 * The dashboard shows the ESP32 sketch via `import ... from '*.ino?raw'`.
 * Replace the Wi-Fi credentials with placeholders at build time so a real
 * SSID / password typed into the sketch can never end up in the public bundle.
 */
function sanitizeFirmwareSource(): Plugin {
  return {
    name: 'sanitize-firmware-source',
    enforce: 'pre',
    load(id) {
      const [file, query] = id.split('?');
      if (query !== 'raw' || !file.endsWith('.ino')) return null;
      const source = fs.readFileSync(file, 'utf-8')
        .replace(/(const\s+char\s*\*\s*WIFI_SSID\s*=\s*)"[^"]*"/, '$1"YOUR_WIFI_SSID"')
        .replace(/(const\s+char\s*\*\s*WIFI_PASSWORD\s*=\s*)"[^"]*"/, '$1"YOUR_WIFI_PASSWORD"');
      return `export default ${JSON.stringify(source)};`;
    }
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [sanitizeFirmwareSource(), react()],
  server: {
    port: 5173,
    host: true
  }
});
