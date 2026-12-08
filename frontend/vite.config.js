import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  build: {
    target: 'es2022',
    cssCodeSplit: true,
    // xlsx / jspdf 等大库只在导入或导出时按需加载，不进入首屏
    chunkSizeWarningLimit: 650,
    rollupOptions: {
      output: {
        // 稳定的第三方库单独成块（PDF/Excel/Word 解析库已是动态 import，交由 Rollup 自动拆分），利用浏览器长期缓存；业务代码变更不影响 vendor 缓存
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('@xyflow') || id.includes('d3-')) return 'vendor-flow'
          if (id.includes('marked') || id.includes('dompurify')) return 'vendor-markdown'
          if (id.includes('lucide')) return 'vendor-icons'
          if (id.includes('/vue/') || id.includes('@vue')) return 'vendor-vue'
        },
      },
    },
  },
})
