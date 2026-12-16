
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

const server = process.env.VITE_PROXY_TARGET || 'http://localhost:5050';

export default defineConfig({
	plugins: [react()],

	resolve: {
		alias: {
			'~': path.resolve(__dirname, 'src'),
		},
	},

	server: {
		port: 5173,
		allowedHosts: [
			'sb-gnr1dgk7nz8u.vercel.run',
			'.vercel.run',
		],
		proxy: {
			'/api': server,
			'/uploads': server,
			'/socket.io': {
				target: server,
				ws: true,
			},
		},
	},

	preview: {
		allowedHosts: true,
	},
});
