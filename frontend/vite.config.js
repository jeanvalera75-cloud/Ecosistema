import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
const proxy=Object.fromEntries(['auth','history','places','routes','mapa','asistente','simulation','traffic-map','health']
 .map(k=>['/'+k, {target:'http://127.0.0.1:8765', changeOrigin:true}]))
export default defineConfig({plugins:[react()],server:{proxy},preview:{proxy},
  build:{outDir:'../cloud/site',emptyOutDir:true}})
