import {
  PDFDocument,
  drawSvgPath,
  drawObject,
  pushGraphicsState,
  popGraphicsState,
  translate,
  scale,
  rgb,
  grayscale,
  type PDFName,
  type PDFRef,
} from 'pdf-lib'
import {
  GRID_STROKES,
  GRID_THEMES,
  SHENLUN,
  type GridTheme,
  type ShenlunLayoutResult,
} from './shenlunLayout'

const MM_TO_PT = 72 / 25.4

export interface PdfPagePayload {
  doc: ShenlunLayoutResult
  markerPaths: { path: string; x: number; y: number }[]
  headerRightPath?: { path: string; x: number; y: number }
  footerLeftPath?: { path: string; x: number; y: number }
  footerPath?: { path: string; x: number; y: number }
}

export interface PdfExportPayload {
  pages: PdfPagePayload[]
  shapes: Map<string, string>
  ink: number // 15..85
  gridTheme?: GridTheme
}

function hexToRgb(hex: string) {
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255
  return { r, g, b }
}

self.onmessage = async ({ data }: MessageEvent<PdfExportPayload>) => {
  const { pages, shapes, ink, gridTheme = 'red' } = data
  try {
    const pdf = await PDFDocument.create()
    pdf.setTitle(`长风贴 · 申论答题卡（共${pages.length}页）`)

    const W = SHENLUN.pageW * MM_TO_PT
    const H = SHENLUN.pageH * MM_TO_PT

    const theme = GRID_THEMES[gridTheme] ?? GRID_THEMES.red
    const { r, g, b } = hexToRgb(theme.color)
    const mixFrame = (c: number) => 1 - (1 - c) * theme.frameOpacity
    const frameColor = rgb(mixFrame(r), mixFrame(g), mixFrame(b))
    const mixOuter = (c: number) => 1 - (1 - c) * theme.outerOpacity
    const outerColor = rgb(mixOuter(r), mixOuter(g), mixOuter(b))
    const mixInner = (c: number) => 1 - (1 - c) * theme.innerOpacity
    const innerColor = rgb(mixInner(r), mixInner(g), mixInner(b))
    const mixMarker = (c: number) => 1 - (1 - c) * theme.markerOpacity
    const markerColor = rgb(mixMarker(r), mixMarker(g), mixMarker(b))

    const firstDoc = pages[0]?.doc
    if (!firstDoc) throw new Error('没有可导出的页面')

    // Shared grid XObject across all pages (drawSvgPath already multiplies borderWidth by scale)
    const gridOps = [
      ...drawSvgPath(firstDoc.innerPath, {
        x: 0,
        y: H,
        scale: MM_TO_PT,
        color: undefined,
        borderColor: innerColor,
        borderWidth: GRID_STROKES.inner,
      }),
      ...drawSvgPath(firstDoc.outerPath, {
        x: 0,
        y: H,
        scale: MM_TO_PT,
        color: undefined,
        borderColor: outerColor,
        borderWidth: GRID_STROKES.outer,
      }),
      ...drawSvgPath(firstDoc.framePath, {
        x: 0,
        y: H,
        scale: MM_TO_PT,
        color: undefined,
        borderColor: frameColor,
        borderWidth: GRID_STROKES.frame,
      }),
    ]
    const gridRef = pdf.context.register(pdf.context.formXObject(gridOps, { BBox: [0, 0, W, H] }))

    // Shared character XObjects across all pages
    const charRefs = new Map<string, PDFRef>()
    const charGray = grayscale(1 - Math.min(100, Math.max(15, ink)) / 100)
    const boxR = SHENLUN.em * MM_TO_PT

    for (const item of pages) {
      const page = pdf.addPage([W, H])
      page.pushOperators(drawObject(page.node.newXObject('Grid', gridRef)))

      // Page-specific 100..600 / 700..1200 markers
      for (const marker of item.markerPaths) {
        if (!marker.path) continue
        const ops = drawSvgPath(marker.path, {
          x: 0,
          y: 0,
          scale: MM_TO_PT,
          color: markerColor,
          borderColor: undefined,
          borderWidth: 0,
        })
        const ref = pdf.context.register(
          pdf.context.formXObject(ops, { BBox: [-48, -10, 10, 10] }),
        )
        page.pushOperators(
          pushGraphicsState(),
          translate(marker.x * MM_TO_PT, H - marker.y * MM_TO_PT),
          drawObject(page.node.newXObject('Mark', ref)),
          popGraphicsState(),
        )
      }

      // Optional top-right Style A keywords header (e.g. 关键词：县域经济 · 文旅融合)
      if (item.headerRightPath?.path) {
        const headerOps = drawSvgPath(item.headerRightPath.path, {
          x: 0,
          y: 0,
          scale: MM_TO_PT,
          color: markerColor,
          borderColor: undefined,
          borderWidth: 0,
        })
        const headerRef = pdf.context.register(
          pdf.context.formXObject(headerOps, { BBox: [-560, -16, 12, 16] }),
        )
        page.pushOperators(
          pushGraphicsState(),
          translate(item.headerRightPath.x * MM_TO_PT, H - item.headerRightPath.y * MM_TO_PT),
          drawObject(page.node.newXObject('HeaderRight', headerRef)),
          popGraphicsState(),
        )
      }

      // Optional bottom-left attribution credit (only when authorized/specified)
      if (item.footerLeftPath?.path) {
        const leftOps = drawSvgPath(item.footerLeftPath.path, {
          x: 0,
          y: 0,
          scale: MM_TO_PT,
          color: markerColor,
          borderColor: undefined,
          borderWidth: 0,
        })
        const leftRef = pdf.context.register(
          pdf.context.formXObject(leftOps, { BBox: [-12, -16, 260, 16] }),
        )
        page.pushOperators(
          pushGraphicsState(),
          translate(item.footerLeftPath.x * MM_TO_PT, H - item.footerLeftPath.y * MM_TO_PT),
          drawObject(page.node.newXObject('FooterLeft', leftRef)),
          popGraphicsState(),
        )
      }

      // Centered footer page number (e.g. — 1 / 3 —) when multi-page
      if (item.footerPath?.path) {
        const footerOps = drawSvgPath(item.footerPath.path, {
          x: 0,
          y: 0,
          scale: MM_TO_PT,
          color: markerColor,
          borderColor: undefined,
          borderWidth: 0,
        })
        const footerRef = pdf.context.register(
          pdf.context.formXObject(footerOps, { BBox: [-80, -16, 80, 16] }),
        )
        page.pushOperators(
          pushGraphicsState(),
          translate(item.footerPath.x * MM_TO_PT, H - item.footerPath.y * MM_TO_PT),
          drawObject(page.node.newXObject('Footer', footerRef)),
          popGraphicsState(),
        )
      }

      const charKeys = new Map<string, PDFName>()
      for (const slot of item.doc.slots) {
        const pathData = shapes.get(slot.ch)
        if (!pathData) continue

        if (!charRefs.has(slot.ch)) {
          const ops = drawSvgPath(pathData, {
            x: 0,
            y: 0,
            scale: MM_TO_PT,
            color: charGray,
            borderColor: undefined,
            borderWidth: 0,
          })
          charRefs.set(
            slot.ch,
            pdf.context.register(
              pdf.context.formXObject(ops, { BBox: [-boxR, -boxR, boxR, boxR] }),
            ),
          )
        }
        if (!charKeys.has(slot.ch)) {
          charKeys.set(slot.ch, page.node.newXObject('Char', charRefs.get(slot.ch)!))
        }

        const s = slot.scale ?? 1
        if (s !== 1) {
          page.pushOperators(
            pushGraphicsState(),
            translate(slot.x * MM_TO_PT, H - slot.y * MM_TO_PT),
            scale(s, s),
            drawObject(charKeys.get(slot.ch)!),
            popGraphicsState(),
          )
        } else {
          page.pushOperators(
            pushGraphicsState(),
            translate(slot.x * MM_TO_PT, H - slot.y * MM_TO_PT),
            drawObject(charKeys.get(slot.ch)!),
            popGraphicsState(),
          )
        }
      }
    }

    const bytes = await pdf.save()
    self.postMessage({ bytes })
  } catch (err) {
    self.postMessage({
      error: err instanceof Error ? err.message : 'PDF 生成失败，请重试',
    })
  }
}
