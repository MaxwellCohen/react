import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    react({
      babel: {
        // Must run first so the compiler sees original source.
        plugins: ['babel-plugin-react-compiler'],
      },
    }),
  ],
});
