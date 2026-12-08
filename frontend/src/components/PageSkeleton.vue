<template>
  <!-- 异步页面加载占位：骨架屏而非空白，避免布局跳动 -->
  <div class="page-skeleton" role="status" aria-label="页面加载中">
    <div class="sk sk-title"></div>
    <div class="sk sk-line"></div>
    <div class="sk-grid">
      <div v-for="i in 6" :key="i" class="sk sk-card"></div>
    </div>
  </div>
</template>

<style scoped>
.page-skeleton { padding: 8px 4px 24px; }
.sk { border-radius: 12px; background: linear-gradient(90deg, #eef1f5 25%, #f7f8fa 45%, #eef1f5 65%) 0 0 / 300% 100%; animation: sk 1.3s ease-in-out infinite; }
.sk-title { width: 220px; height: 26px; margin-bottom: 12px; }
.sk-line { width: min(520px, 80%); height: 14px; margin-bottom: 28px; }
.sk-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 16px; }
.sk-card { height: 148px; border-radius: 16px; }
@keyframes sk { to { background-position: -150% 0; } }
@media (prefers-reduced-motion: reduce) { .sk { animation: none; } }
</style>
