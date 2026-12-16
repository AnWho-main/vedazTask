import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from "node:path";

// In development the app talks to the server through this proxy, so there is nothing to configure.
const server = process.env.VITE_PROXY_TARGET || 'http://localhost:5050';

export default defineConfig({
	plugins: [react()],
	resolve: { alias: { "~": path.resolve(__dirname, "src") } },
	server: {
		port: 5173,
		allowedHosts: true,
		proxy: {
			'/api': server,
			'/uploads': server,
			'/socket.io': { target: server, ws: true },
		},
	},
	preview: {
		allowedHosts: true,
	},
});
