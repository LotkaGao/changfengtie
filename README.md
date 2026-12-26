# 长风贴（Cháng Fēng Tiè）

面向考公 / 考编人群的极简申论字帖生成器——**纸上的申论，从这里开始**。

## 核心特点

- **1:1 真实毫米国考申论格**：固定 A4 纵向（`210 × 297 mm`），`25 格 × 24 行 = 600 格/页`（单格 `7.6 × 7.6 mm`，字身 `6.8 mm`），每 4 行自动标注 `100字..600字`（长文顺延 `700..1200..1800字`）。
- **地道申论排版引擎**：
  - 行首句号/逗号自动与上一行末字合占一格；
  - 双标点（`”，`、`”。`、`：“`、`。”` 等）合占一格且保持原字号、贴近下边线；
  - 序号 `1.` 合占一格，连续数字/字母（如 `2026年`、`12345热线`）采用 `1/4 + 3/4` 半格等距排布；
  - 粘贴自动去除空段并段首空两格，粘贴多少字自动生成多少页。
- **纯本地矢量导出与隐私保护**：内置开源免费商用字体（霞鹜文楷、清松手写体），支持上传本地 `.ttf / .otf` 字体并持久保存至浏览器 IndexedDB；通过 Web Worker 生成无水印 1:1 矢量 PDF（支持「朱红 / 黑白」格线切换）。
- **右侧三联书签**：「文稿」实时编辑、「拾萃」内置精选申论范文/规范词一键入帖、「时评」权威时政官网直达（支持自定义增删、改 Logo 与拖动排序）。

## 本地开发与构建

```bash
npm install
npm run dev      # 启动本地开发预览
npm test         # 运行排版引擎单元测试
npm run build    # 类型检查并构建 dist/
npm run preview  # 本地预览生产构建
```

## 部署说明

本项目为纯前端静态站点，构建产物在 `dist/` 目录，可直接部署至 **Vercel** 或 **Cloudflare Pages**：
- **Build Command**: `npm run build`
- **Output Directory**: `dist`

## 字体许可

- [霞鹜文楷 (LXGW WenKai)](https://github.com/lxgw/LxgwWenKai)：SIL Open Font License 1.1（见 `public/fonts/wenkai-OFL.txt`）
- [清松手写体 (JasonHandwriting)](https://github.com/jasonhandwriting/JasonHandwriting)：SIL Open Font License 1.1
